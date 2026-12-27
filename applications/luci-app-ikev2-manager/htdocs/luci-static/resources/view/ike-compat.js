'use strict';
'require baseclass';
'require rpc';
'require ike-errors as errors';
'require ui';
'require poll';

function size(v) {
    const units=['B','KiB','MiB','GiB','TiB'];
    let n=Number(v),i=0;
    while(n>=1024&&i<units.length-1){n/=1024;i++;}
    return n.toFixed(i?2:0)+' '+units[i];
}
function age(s) {
    return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(v=>String(v).padStart(2,'0')).join(':');
}
const api = {};
for (const [method,params] of Object.entries({
    status:[], disconnect:['token'], releasePort:[], configure:['l2tp','xauth','psk','address','dns','lpool','xpool','out'],
    user:['name','password','l2tp','xauth'],remove:['name']
})) api[method]=rpc.declare({object:'ike.compat',method,params,reject:true});

const txt=v=>document.createTextNode(String(v??''));
const btn=(name,click,cls='')=>E('button',{type:'button',class:'btn cbi-button '+cls,click},[txt(name)]);
const flex=(...children)=>E('div',{style:'display:flex;gap:1rem;align-items:center;flex-wrap:wrap;margin:.8rem 0'},children);
function field(label,value='',type='text',hint='') {
    const input=E('input',{class:'cbi-input-text',type,autocomplete:type==='password'?'new-password':'off',placeholder:hint});
    input.value=value;
    return {input,node:E('label',{style:'display:grid;gap:.35rem'},[txt(label),input])};
}
function toggle(title,on) {
    const input=E('input',{type:'checkbox'});
    input.checked=!!on;
    return {input,node:E('label',{},[input,txt(' '+title)])};
}
function secret(label,hint) {
    const f=field(label,'','password',hint);
    f.node.append(flex(btn(_('Generate'),()=>{
        const bytes=crypto.getRandomValues(new Uint8Array(20));
        f.input.value=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
        f.input.type='text';
    }),btn(_('Show / hide'),()=>{f.input.type=f.input.type==='text'?'password':'text';})));
    return f;
}
return baseclass.extend({
    handleSave:null,handleSaveApply:null,handleReset:null,
    load(){return api.status();},
    render(state){
        const write=location.protocol==='https:'&&L.hasViewPermission();
        const root=E('div'),live=E('div');
        let busy=false;
        const warn=e=>ui.addNotification(null,E('p',{},[txt(e.message||e)]),'error');
        const close=()=>ui.hideModal();
        const details=E('details',{},[E('summary',{},[txt(_('Recent authentication and configuration logs'))]),
            E('pre',{style:'white-space:pre-wrap;overflow-wrap:anywhere;max-height:20rem;overflow:auto'})]);
        let polling=false,revision=0;
        function disconnect(row) {
            const protocol=row.kind==='l2tp'?'L2TP/IPsec':'Cisco XAuth';
            ui.showModal(_('Disconnect session'),[
                E('p',{},[txt(_('Disconnect %s via %s (%s → %s)? The device can reconnect.').format(row.name, protocol, row.peer, row.ip))]),
                flex(btn(_('Cancel'),close),btn(_('Confirm disconnection'),async()=>{
                    if(busy)return;
                    busy=true;revision++;
                    try{
                        const result=await api.disconnect(row.token);
                        if(!result.ok)throw Error(result.error ? errors.message(result.error) : _('Disconnection unconfirmed'));
                        ui.addNotification(null,E('p',{},[txt(_('Session disconnected'))]),'info');
                    }catch(e){warn(e);}
                    finally{close();busy=false;await refresh();}
                },'cbi-button-negative'))]);
        }
        function update(s) {
            const log=details.querySelector('pre');
            const message=s.logError?_('Unable to read the system log. Check logread.'):s.log||_('No records');
            if(log.textContent!==message)log.textContent=message;
            const ok=Array.isArray(s.rows),rows=ok?s.rows:[];
            const count=k=>ok?rows.filter(r=>!r.pending&&(!k||r.kind===k)).length:'—';
            const service=k=>s.error?_('Unknown'):!s[k]?_('Off'):s[k+'Up']?_('Loaded'):_('Not ready');
            const cards=[['L2TP/IPsec',service('l2tp')],['Cisco XAuth',service('xauth')],
                [_('Active sessions'),count()],[_('L2TP sessions'),count('l2tp')],[_('XAuth sessions'),count('xauth')]];
            const headers=[_('Protocol'),_('User'),_('Status'),_('Tunnel address'),_('Peer address'),_('Connected for'),_('Upload / download'),_('Actions')];
            const table=E('div',{style:'overflow:auto'},[E('table',{class:'table'},[
                E('thead',{},[E('tr',{class:'tr'},headers.map(h=>E('th',{class:'th'},[txt(h)])))]),
                E('tbody',{},rows.map(r=>E('tr',{class:'tr'},[
                    r.kind==='l2tp'?'L2TP/IPsec':'Cisco XAuth',r.name,r.pending?_('Pending'):_('Online'),
                    r.ip,r.peer,age(r.age),size(r.rx)+' / '+size(r.tx),write?btn(_('Disconnect'),()=>disconnect(r)):_('Read only')
                ].map(v=>E('td',{class:'td'},[typeof v==='string'?txt(v):v])))))])]);
            live.replaceChildren(flex(btn(_('Refresh'),refresh),E('small',{},[txt(_('Updated at %s · Refreshes every 5 seconds · Listening on %s').format(new Date().toLocaleTimeString(), s.address || '—'))])),
                E('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:10px;margin:1rem 0'},
                    cards.map(([k,v])=>E('div',{style:'border:1px solid #8799aa55;border-radius:8px;padding:14px'},[
                        E('small',{},[txt(k)]),E('div',{style:'font-size:1.35rem;font-weight:600;margin-top:5px'},[txt(v)])]))),
                E('h3',{},[txt(_('Online devices'))]),!ok?E('p',{},[txt(_('Session status unavailable. Refresh to retry.'))]):rows.length?table:E('p',{},[txt(_('No L2TP or XAuth users connected.'))]));
        }
        async function refresh(){
            if(busy||document.hidden||!root.isConnected||root.closest('[hidden]'))return;
            const seq=++revision;
            try{const s=await api.status();if(seq===revision)update(s);}
            catch(e){if(seq===revision)update({error:true,logError:true});}
        }
        async function apply(fn){
            if(busy)return;
            busy=true;revision++;
            try{
                const r=await fn();
                if(!r.ok)throw Error(r.error ? errors.message(r.error) : _('Operation unconfirmed'));
                close();
                state=await api.status();
                draw();
                root.dispatchEvent(new CustomEvent('ike-changed',{bubbles:true}));
                ui.addNotification(null,E('p',{},[txt(_('Settings applied'))]),'info');
            }catch(e){warn(e);}finally{busy=false;}
        }
        function edit(u){
            const name=field(_('Username'),u?.name||'');
            name.input.readOnly=!!u;
            const pw=secret(_('Password'),u?_('Leave blank to keep the password'):_('At least 12 characters'));
            const l=toggle(_('Allow L2TP'),u?.l2tp),x=toggle(_('Allow XAuth'),u?.xauth);
            ui.showModal(u?_('Edit user'):_('Add user'),[
                name.node,pw.node,flex(l.node,x.node),
                E('p',{},[txt(_('Disable both protocols to deactivate this user. Changing the password or revoking access disconnects affected sessions.'))]),
                flex(btn(_('Cancel'),close),btn(_('Save user'),()=>apply(()=>api.user(name.input.value.trim(),pw.input.value,l.input.checked,x.input.checked)),'cbi-button-positive'))]);
        }
        function draw(){
            if(state.error)throw Error(errors.message(state.error));
            root.replaceChildren(E('h2',{},[txt(_('L2TP and Cisco IPsec'))]),live);
            update(state);
            if(!write)root.append(E('p',{},[txt(_('HTTPS and write access are required to make changes.'))]));
            if(write&&state.stockIdle)root.append(flex(E('p',{},[txt(_('The system xl2tpd service is enabled. Release its port if no other service needs L2TP.'))]),
                btn(_('Release system L2TP port'),()=>ui.showModal(_('Disable system xl2tpd'),[E('p',{},[txt(_('Check that no other service uses xl2tpd. This stops the system instance and disables it at startup.'))]),flex(btn(_('Cancel'),close),btn(_('Confirm and disable'),()=>apply(()=>api.releasePort())))]))));
            root.append(E('h3',{},[txt(_('Users and protocol access'))]));
            if(write)root.append(btn(_('Add user'),()=>edit()));
            const body=E('tbody');
            for(const u of state.users||[]){
                const ops=write?flex(btn(_('Edit'),()=>edit(u)),btn(_('Delete'),()=>ui.showModal(_('Delete user'),[
                    E('p',{},[txt(_('Delete %s?').format(u.name))]),flex(btn(_('Cancel'),close),btn(_('Confirm deletion'),()=>apply(()=>api.remove(u.name)),'cbi-button-negative'))]))):txt(_('Read only'));
                body.append(E('tr',{class:'tr'},[u.name,u.l2tp?_('Allowed'):_('Denied'),u.xauth?_('Allowed'):_('Denied'),ops].map(v=>E('td',{class:'td'},[typeof v==='string'?txt(v):v]))));
            }
            root.append(E('table',{class:'table'},[E('thead',{},[E('tr',{class:'tr'},[_('User'),'L2TP','XAuth',_('Actions')].map(v=>E('th',{class:'th'},[txt(v)])))]),body]));
            const l=toggle(_('Enable L2TP/IPsec'),state.l2tp),x=toggle(_('Enable Cisco IPsec XAuth'),state.xauth);
            const key=secret(_('Pre-shared key (PSK)'),state.hasPsk?_('Already set. Leave blank to keep it.'):_('At least 24 characters'));
            const fields=[[_('Listen address (IPv4) or device'),'listen'],[_('Client DNS'),'dns'],[_('L2TP address pool (/24)'),'lpool'],[_('XAuth address pool (/24)'),'xpool']].map(([label,k])=>field(label,state[k]||'','text'));
            const section=E('fieldset',{},[flex(l.node,x.node),flex(...fields.map(v=>v.node)),key.node]);
            section.disabled=!write;
            root.append(E('h3',{},[txt(_('Connection settings'))]),section,
                E('p',{},[txt(_('All protocols share the listener, DNS and outbound interface. Select a device to follow IP changes. Use separate private /24 networks. Set access and routing in the setup wizard.'))]),
                E('p',{},[txt(_('Passwords and PSKs accept letters, digits and _+@%.,:!=-. Saved secrets are hidden. Add a user before enabling a protocol.'))]));
            if(write)root.append(btn(_('Apply connection settings'),()=>apply(()=>api.configure(l.input.checked,x.input.checked,key.input.value,...fields.map(v=>v.input.value.trim()),state.out||'')),'cbi-button-positive'));
            root.append(E('h3',{},[txt(_('Connection help and logs'))]),
                E('p',{},[txt(_('Use a public IPv4 address if DDNS is unavailable. Both protocols use the same PSK and require a username and password. Forward UDP 500 and 4500 through upstream NAT. Keep unencrypted UDP 1701 closed.'))]),details);
        }
        draw();
        poll.add(async()=>{if(polling)return;polling=true;try{await refresh();}finally{polling=false;}},5);
        document.addEventListener('visibilitychange',refresh);
        root.addEventListener('ike-show',refresh);
        return root;
    }
});
