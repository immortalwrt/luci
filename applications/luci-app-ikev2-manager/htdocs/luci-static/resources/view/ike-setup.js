'use strict';
'require baseclass';
'require rpc';
'require ike-errors as errors';
'require ui';

const calls={};
for(const [method,params] of Object.entries({
    status:['checkPort'],save:['host','address','out','dns','pool','lpool','xpool','v2','xauth','l2tp','psk','name','password','internet','home','lan','profile','takeover'],
    backup:[],begin:[],append:['token','data','offset'],read:['token','offset'],
    preview:['token','key'],restore:['token','key','digest'],discard:['token']
})) {
    const call=rpc.declare({object:'ike.setup',method,params,reject:true});
    calls[method]=async(...args)=>{
        const res=await call(...args);
        if(!res||res.error)throw Error(res?.error ? errors.message(res?.error) : _('No response'));
        return res;
    };
}
const text=v=>document.createTextNode(String(v??''));
const label=(t,v)=>E(t,{},[text(v)]);
const row=(...children)=>E('div',{style:'display:flex;gap:1rem;align-items:center;flex-wrap:wrap;margin:1rem 0'},children);
const item=(name,input)=>E('label',{style:'display:grid;gap:.4rem'},[text(name),input]);
const field=(val='',placeholder='',type='text')=>E('input',{type,value:val,placeholder,autocomplete:'off',class:'cbi-input-text'});
const check=on=>{const x=E('input',{type:'checkbox'});x.checked=on;return x;};
const toggle=(name,x)=>E('label',{},[x,text(' '+name)]);
function button(title,fn,primary=false){
    const b=E('button',{type:'button',class:'btn cbi-button '+(primary?'cbi-button-positive':''),click:async()=>{
        if(b.disabled)return;
        b.disabled=true;
        try{await fn();}catch(e){ui.addNotification(null,label('p',e.message||e),'error');}
        finally{b.disabled=false;}
    }},[text(title)]);
    return b;
}
function secret(title,input){
    return item(title,row(input,button(_('Generate'),()=>{
        input.value=Array.from(crypto.getRandomValues(new Uint8Array(20)),b=>b.toString(16).padStart(2,'0')).join('');
        input.type='text';
    })));
}
const close=()=>ui.hideModal();
function summary(d){
    const p=d.profile||{};
    return [
        label('p',(d.host||'—')+' · '+(d.listen||d.address||'—')+' · DNS '+(d.dns||'—')),
        label('p',d.access?
            _('Internet %s · Home LAN %s').format(d.access.internet ? d.out : _('Off'), d.access.home ? d.access.lan : _('Off')):
            _('Previous outbound interface %s').format(d.out || _('Off'))),
        label('p',['v2','l2tp','xauth'].map((k,i)=>['IKEv2','L2TP','XAuth'][i]+' '+(d[k]?['pool','lpool','xpool'].map(x=>d[x])[i]:_('Off'))).join(' · ')),
        label('p', [p.first?p.first+' – '+p.last:'',p.extra?'IPv4 + '+p.extra:'',
            p.legacy?_('Legacy'):'',p.restrict?_('Restricted'):'',
            p.mss?'MSS '+p.mss:'',p.proxy?'HomeProxy DNS/TCP/UDP '+[p.dnsPort,p.tcpPort,p.udpPort].join('/')+' · mark '+p.mark+' '+p.dnsTargets:''].filter(Boolean).join(' · '))
    ];
}
async function backup(){
    const meta=await calls.backup(), bytes=new Uint8Array(meta.size);
    try{
        for(let n=0;n<meta.size;){
            const data=atob((await calls.read(meta.token,n)).data);
            if(!data.length)throw Error(_('Incomplete backup'));
            bytes.set(Uint8Array.from(data,x=>x.charCodeAt(0)),n);
            n+=data.length;
        }
    }finally{await calls.discard(meta.token);}
    ui.showModal(_('Recovery key'),[
        label('p',_('Save this key separately. It is shown only once.')),
        label('pre',meta.password),
        row(button(_('Download encrypted backup'),()=>{
            const a=document.createElement('a');
            a.download='ipsec-manager.enc';
            a.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
            a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        },true),button(_('Close'),close))
    ]);
}
async function preview(file,key){
    if(!file||!file.size||file.size>16777216||!key)throw Error(_('Select a backup (≤16 MiB) and enter the key'));
    const {token}=await calls.begin();
    try{
        for(let n=0;n<file.size;n+=12288){
            const bytes=new Uint8Array(await file.slice(n,n+12288).arrayBuffer());
            await calls.append(token,btoa(String.fromCharCode(...bytes)),n);
        }
        const v=await calls.preview(token,key);
        ui.showModal(_('Verify backup'),[
            ...summary(v),label('p',_('Certificates %s · CRL #%s · Revoked %s · Accounts %s').format(v.clients || 0, v.crlNumber || 0, v.revoked || 0, v.accounts)),
            label('pre',v.fingerprint||_('No CA')),
            label('p',_('Use the latest backup. Verify revocations and stop changes at the original issuer.')),
            row(button(_('Cancel'),async()=>{close();await calls.discard(token);}),button(_('Restore'),async()=>{
                await calls.restore(token,key,v.digest);location.reload();
            },true))
        ]);
    }catch(e){await calls.discard(token);throw e;}
}
return baseclass.extend({
    handleSave:null,handleSaveApply:null,handleReset:null,
    load(){return calls.status(false);},
    render(d){
        const root=E('div',{},[label('h2',_('IPsec Setup'))]);
        if(d.configured||d.initialized)root.append(...summary(d));
        if(location.protocol!=='https:'||!L.hasViewPermission()){
            root.append(label('p',_('HTTPS and write permission required')));return root;
        }
        if(d.configured||d.initialized){
            root.append(row(button(_('Backup all'),backup,true)),label('p',_('Includes all protocols, certificates, private keys, PSKs, accounts, permissions and revocations.')));
        }else{
            const file=E('input',{type:'file'}),key=field('','','password');
            root.append(E('details',{},[label('summary',_('Restore backup')),
                row(item(_('Backup'),file),item(_('Recovery key'),key),button(_('Preview'),()=>preview(file.files[0],key.value.trim())))]));
        }
        const v=check(d.configured?d.v2:true),l=check(d.l2tp),x=check(d.xauth);
        const net=d.network||{devices:[]};
        function select(options,value){
            if(value&&!options.some(([k])=>k===value))options.push([value,_('%s · Check').format(value)]);
            const el=E('select',{class:'cbi-input-select'},options.map(([k,t])=>E('option',{value:k},[text(t)])));
            el.value=value;
            return el;
        }
        const numeric=h=>/^[0-9.]+$/.test(h);
        const mode=select([['domain',_('Domain (DDNS)')],['ip',_('Static public IPv4')]],numeric(d.host)?'ip':'domain');
        const host=field(d.host);
        host.readOnly=mode.disabled=d.initialized;
        const help=label('p','');
        function hint(){
            host.placeholder=mode.value==='ip'?'IPv4':'vpn.example.com';
            help.textContent=d.initialized?_('Change via IKEv2 certificate renewal'):
                mode.value==='ip'?_('Use a permanent public address. IP changes require a new certificate.'):
                _('Point DNS to the public IP. For dynamic addresses, enter the DDNS name only.');
        }
        mode.onchange=()=>{host.value='';hint();};hint();
        const identity=E('div',{},[row(item(_('Address type'),mode),item(_('Server address'),host)),help]);
        const listen=[['',_('Select')]],egress=[['',_('Select')]];
        for(const {device,names,ips} of net.devices){
            const title=[names.join('/'),device,ips.join(', ')].filter(Boolean).join(' · ');
            if(ips.length===1)listen.push([device,title]);
            for(const ip of ips)listen.push([ip,ip+' · '+_('%s (fixed)').format(device)]);
            egress.push([device,title]);
        }
        const wan=net.wan||'';
        const addr=select(listen,d.configured?(d.listen||d.address):wan);
        const old=d.configured&&!d.access;
        const internet=check(d.access?d.access.internet:!old||!!d.out);
        const home=check(d.access?d.access.home:!old);
        const out=select([...egress],d.out||wan);
        const lan=select([...egress],d.access?.lan||net.lan||'');
        const advanced=E('details');
        const syncAccess=()=>{
            out.disabled=!internet.checked;
            lan.disabled=!home.checked;
        };
        internet.onchange=home.onchange=syncAccess;syncAccess();
        const dns=field(d.configured?d.dns:net.resolver||'','IPv4');
        const pool=field(d.pool),lp=field(d.lpool),xp=field(d.xpool),psk=field('',d.hasPsk?_('Leave blank to keep'):'24+','password');

        const name=field(),password=field('','12+','password');
        advanced.append(label('summary',_('Advanced settings')),
            row(item(_('Listen'),addr),item(_('Internet interface'),out),item(_('LAN interface'),lan),item('DNS',dns)),
            label('p',_('One interface can serve both networks. You can change the DNS server.')),
            row(item('IKEv2 /24',pool),item('L2TP /24',lp),item('XAuth /24',xp)));
        const opt=d.profile||{}, controls={};
        function setting(key,title,hint=''){
            const input=controls[key]=field(opt[key]??'',hint);
            input.style.width='12rem';
            return item(title,input);
        }
        function flag(key,title){
            return toggle(title,controls[key]=check(!!opt[key]));
        }
        advanced.append(label('h4',_('IKEv2 · Client compatibility')),
            row(setting('first',_('First'),'10.218.12.10'),setting('last',_('Last'),'10.218.12.250'),
                setting('extra',_('Also listen on')),setting('mss',_('TCP MSS · 0 = Off'))),
            label('p',_('Leave both endpoints blank for the entire pool. For dynamic PPPoE addresses, select the listening device.')),
            row(flag('legacy',_('Legacy clients')),flag('restrict',_('Restrict router services'))),
            label('p',_('Legacy: UDP encapsulation, MOBIKE off, AES-128 fallback, CHILD SA 24h.')));
        advanced.append(label('p',_('Router restrictions allow DNS and proxy traffic. Set LAN access separately.')));
        const hp=E('div',{},[
            label('p',_('Enable HomeProxy with Redirect TCP and TProxy UDP and allow Internet and LAN access. These settings only match ports and marks.')),
            row(setting('dnsPort','DNS'),setting('tcpPort','TCP Redirect'),setting('udpPort','UDP TProxy'),setting('mark','UDP mark')),
            row(setting('dnsTargets',_('Additional DNS servers (space-separated)')),
                button(_('Read HomeProxy'),()=>{
                    if(!d.detected?.dnsPort)throw Error(_('HomeProxy settings unavailable'));
                    for(const [k,val] of Object.entries(d.detected))controls[k].value=val;
                }))
        ]);
        advanced.append(row(flag('proxy',_('IKEv2 · HomeProxy'))),hp);
        controls.proxy.onchange=()=>{hp.style.display=controls.proxy.checked?'':'none';};
        controls.proxy.onchange();
        function options(){
            const profile={};
            for(const [key,input] of Object.entries(controls)){
                const value=input.value.trim();
                profile[key]=input.type==='checkbox'?input.checked:typeof opt[key]==='number'?Number(value):value;
            }
            return profile;
        }
        if(!addr.value||!dns.value||(internet.checked&&!out.value)||(home.checked&&!lan.value))advanced.open=true;
        root.append(label('h3',_('1 · Protocols')),row(toggle('IKEv2',v),toggle('L2TP/IPsec',l),toggle('Cisco XAuth',x)),
            label('p',_('IKEv1 is optional. Legacy protocols share a PSK and accept IP addresses. Import an existing CA on the IKEv2 tab before setup.')),
            identity,label('h3',_('2 · Client access')),
            row(toggle(_('Internet'),internet),toggle(_('Home LAN'),home)),
            label('p',_('These settings apply to all protocols. With both options off, clients can only establish a tunnel.')),
            label('p',old?_('Legacy rules stay active until Apply.'):
                _('Review interfaces before applying')),
            advanced);
        const auth=E('div',{},[label('h3',_('3 · Shared access')),
            row(secret('PSK',psk),item(_('New user'),name),secret(_('Password'),password)),
            label('p',_('Save generated credentials before applying. Leave existing accounts blank and manage their permissions on the L2TP and Cisco IPsec tab.'))]);
        const sync=()=>{identity.style.display=v.checked?"":"none";auth.hidden=!(l.checked||x.checked);auth.style.display=auth.hidden?'none':'';};
        v.onchange=l.onchange=x.onchange=sync;sync();
        root.append(auth,row(button(_('Review'),async()=>{
            const values=[host,addr,out,dns,pool,lp,xp].map(e=>e.value.trim());
            if(!v.checked&&!d.initialized)values[0]="";
            const [h,a,o,r,p,b,c]=values;
            if(v.checked&&(!h||(mode.value==='ip'?!/^([0-9]{1,3}\.){3}[0-9]{1,3}$/.test(h):numeric(h)||!h.includes('.'))))
                throw Error(_('Check server address and type'));
            if((v.checked||x.checked||l.checked)&&(!a||!r||(internet.checked&&!o)||(home.checked&&!lan.value))){
                advanced.open=true;
                throw Error(_('Check interfaces and DNS'));
            }
            const access={internet:internet.checked,home:home.checked,lan:lan.value};
            const profile=options();
            if(profile.proxy&&v.checked&&(!access.internet||!access.home))
                throw Error(_('HomeProxy requires Internet and LAN access'));
            if(!profile.first!==!profile.last)
                throw Error(_('Enter both IPv4 endpoints'));
            const flags=[v.checked,x.checked,l.checked];
            const credentials=auth.hidden?['','','']:[psk.value,name.value.trim(),password.value];
            const port=flags[2]?await calls.status(true):{};
            if(port.blocked)throw Error(errors.message(port.blocked));
            const takeover=port.takeover||'';
            const first=!d.configured&&!d.initialized;
            const warning=takeover?[
                label('h4',_('System L2TP service detected')),
                label('p',takeover==='running'?_('The system xl2tpd service is using UDP 1701.'):_('The system xl2tpd service starts at boot and may occupy UDP 1701 after a restart.')),
                label('p',_('Check that no other service needs L2TP. Continuing stops the system instance and disables it at startup so this app can manage L2TP. If applying the settings fails, the app will try to restore the previous state.'))
            ]:[];
            const submit=takeover?(first?_('Release port and initialize'):_('Release port and apply')):_('Apply');
            ui.showModal(_('Confirm'),[
                ...summary({profile,access,host:h,address:a,out:o,dns:r,pool:p,lpool:b,xpool:c,v2:flags[0],xauth:flags[1],l2tp:flags[2]}),
                label('p',_('Changes may disconnect VPN clients.')),
                ...warning,
                row(button(_('Cancel'),close),button(submit,async()=>{
                    ui.showModal(_('Applying settings'),[label('p',_('Please wait until this finishes before refreshing the page.'))]);
                    try{
                        const result=await calls.save(...values,...flags,...credentials,access.internet,access.home,access.lan,JSON.stringify(profile),takeover);
                        if(result.ok!==true)throw Error(_('Save unconfirmed. Check the current settings.'));
                    }catch(e){close();throw e;}
                    ui.showModal(first?_('Initialization complete'):_('Settings updated'),[
                        label('p',flags[0]?_('Settings saved. You can now issue client certificates under IKEv2.'):_('Settings saved and applied.')),
                        button(_('Done'),()=>location.reload(),true)
                    ]);
                },true))
            ]);
        },true)),label('p',_('Next, issue client certificates under IKEv2.')));
        return root;
    }
});
