'use strict';
'require baseclass';
'require rpc';
'require ike-errors as errors';
'require ui';
'require poll';

const api = {};
for (const [method, params] of Object.entries({
    inspect:[], apply:['digest'], server:['host','serial','months'], renew:['name','serial','months','format'], refresh:[], init: ['host'], delete: ['name','serial'], list: [], status: [], issue: ['name','format','months'], export: ['name','format','serial'],
    revoke: ['name','serial'], backup: [], disconnect: ['token']
})) api[method] = rpc.declare({object:'ike.manager', method, params, reject:true});

const text = v => document.createTextNode(String(v ?? ''));
const el = (tag, v, attrs={}) => E(tag, attrs, [text(v)]);
const button = (label, fn, kind='') => el('button',label,{type:'button',class:'btn cbi-button '+kind,click:fn});
const fmt = () => E('select',{class:'cbi-input-select'},[
    el('option','Apple · .mobileconfig',{value:'mobileconfig'}),
    el('option','Windows · .p12',{value:'p12'}),
    el('option','Android strongSwan · .sswan',{value:'sswan'})
]);
function grid(headers,rows) {
    return E('div',{style:'overflow:auto'},[E('table',{class:'table'},[
        E('tr',{class:'tr table-titles'},headers.map(h=>el('th',h,{class:'th'}))),
        ...rows.map(row=>E('tr',{class:'tr'},row.map(c=>E('td',{class:'td'},[c instanceof Node?c:text(c)]))))
    ])]);
}
function size(v) {
    const units=['B','KiB','MiB','GiB','TiB'];
    let n=Number(v),i=0;
    while(n>=1024&&i<units.length-1){n/=1024;i++;}
    return n.toFixed(i?2:0)+' '+units[i];
}
function age(s) {
    return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(v=>String(v).padStart(2,'0')).join(':');
}
function save(result) {
    const bytes=Uint8Array.from(atob(result.data),x=>x.charCodeAt(0));
    const a=document.createElement('a');
    a.download=result.file;
    a.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
function check(result) {
    if(!result || result.error) throw Error(result?.error ? errors.message(result?.error) : _('No response'));
    return result;
}
return baseclass.extend({
    handleSave:null, handleSaveApply:null, handleReset:null,
    load() { return Promise.all([api.status(),api.list().catch(()=>({error:_('Certificate issuer unreachable')}))]); },
    render(data) {
        let [state,inventory]=data, busy=false;
        const root=E('div',{}), status=E('div',{}), list=E('div',{}), detail=E('div',{}), banner=E('div',{});
        const secure=location.protocol==='https:';
        const writable=secure && L.hasViewPermission();
        const close=()=>ui.hideModal();
        const cancel=()=>button(_('Off'),close);
        const actions=(...children)=>E('div',{style:'display:flex;gap:.5rem;flex-wrap:wrap;align-items:center'},children);
        const warn=e=>ui.addNotification(null,el('p',e.message||e),'error');
        let revision=0;
        const refresh=async(full=true)=>{
            const seq=++revision;
            if(full) inventory=await api.list().catch(()=>({error:_('Certificate issuer unreachable')}));
            const next=check(await api.status());
            if(seq!==revision)return;
            state=next;
            draw();
        };
        function modal(title,body,label,fn,danger=false,reload=false) {
            const go=button(label,async()=>{
                if(busy)return;
                busy=true;revision++; go.disabled=true;
                try {
                    const res=check(await fn());
                    if(reload){location.reload();return;}
                    close();
                    if(res.password) {
                        const controls=[el('p',res.archive?_('Download the encrypted backup. Store the recovery key separately.'):_('Use this password during installation. Send it separately from the profile. It is shown only once.')),
                            el('p',res.file||res.archive),el('pre',res.password,{style:'user-select:all;white-space:pre-wrap;overflow-wrap:anywhere'})];
                        if(res.file) controls.push(button(res.archive?_('Download backup'):_('Download encrypted profile'),()=>save(res),'cbi-button-positive'));
                        controls.push(cancel());
                        ui.showModal(res.archive?_('Save recovery key'):_('Download client profile'),controls);
                    } else ui.addNotification(null,el('p',res.loaded?(res.revoked ? _('Verified active CRL #%s. Disconnect existing sessions separately.') : _('Verified active CRL #%s.')).format(res.crlNumber):_('Operation completed.')),'info');
                    await refresh();
                    root.dispatchEvent(new CustomEvent('ike-changed',{bubbles:true}));
                } catch(e){ warn(e); await refresh().catch(warn); }
                finally {busy=false;go.disabled=false;}
            },danger?'cbi-button-negative':'cbi-button-positive');
            ui.showModal(title,[...body,actions(cancel(),go)]);
        }
        function term(){
            return E('input',{type:'number',class:'cbi-input-text',value:12,min:1,max:120});
        }
        function issue(c) {
            const name=E('input',{placeholder:_('For example, Phone-01'),maxlength:40,class:'cbi-input-text'});
            const format=fmt();
            const months=term();
            const body=c?[el('p',_('Export the profile for %s with its existing private key. Give it only to the device owner.').format(c.name))]:
                [el('p',_('Use a unique name for each device. Start with a letter or digit and use only ASCII letters, digits, hyphens and underscores.')),actions(name,el('span',_('Validity in months')),months)];
            modal(c?_('Export %s').format(c.name):_('Issue client certificate'),[...body,el('p',_('Select installation format')),format],c?_('Generate profile'):_('Issue certificate and generate profile'),()=>{
                if(c)return api.export(c.name,format.value,c.serial);
                if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(name.value)) throw Error(_('Invalid device name'));
                return api.issue(name.value,format.value,+months.value);
            });
        }
        let failuresOnly=false;
        function draw() {
            const known=Array.isArray(state.rows), sessions=known?state.rows:[];
            const online=sessions.filter(s=>!s.pending);
            const clients=inventory.clients||[];
            const cards=[['IKEv2',state.up?_('Loaded'):_('Disabled')],[_('Active sessions'),known?online.length:'—'],[_('Total certificates'),inventory.error?'—':clients.length],
                [_('Revoked'),clients.filter(c=>c.revoked).length],[_('CRL number'),inventory.crlNumber]];
            status.replaceChildren(E('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:10px;margin:1rem 0'},
                cards.map(([k,v])=>E('div',{style:'border:1px solid #8799aa55;border-radius:8px;padding:14px'},[
                    el('small',k),el('div',v,{style:'font-size:1.35rem;font-weight:600;margin-top:5px'})]))),
                el('h3',_('Online devices')),!known?el('p',_('Session status unavailable. Refresh to retry.')):sessions.length?grid([_('Identity'),_('Status'),_('Tunnel address'),_('Peer address'),_('Connected for'),_('Upload / download'),_('Actions')],sessions.map(s=>[
                    s.name,s.pending?_('Pending'):_('Online'),s.ip,s.peer,age(s.age),size(s.rx)+' / '+size(s.tx),writable?button(_('Disconnect'),()=>modal(_('Disconnect session'),[el('p',_('Disconnect %s? The device can reconnect.').format(s.name))],_('Confirm disconnection'),()=>api.disconnect(s.token),true)):_('Read only')
                ])):el('p',_('No active IKEv2 sessions.')));
            const items=clients.map(c=>{
                const ops=[];
                if(writable && c.exportable && !c.expired && !c.revoked) ops.push(button(_('Export'),()=>issue(c)));
                if(writable && !c.revoked) ops.push(button(_('Renew'),()=>{
                    const months=term(),format=fmt();
                    modal(_('Renew %s').format(c.name),[el('p',_('This immediately revokes the old certificate. Install the new profile on the device.')),actions(el('span',_('Validity in months')),months,format)],_('Replace and revoke old certificate'),()=>api.renew(c.name,c.serial,+months.value,format.value),true);
                }));
                if(writable && c.revoked) ops.push(button(_('Delete'),()=>modal(_('Delete %s').format(c.name),[el('p',_('Permanently delete the device certificate and private key. The revocation record will be retained.'))],_('Confirm deletion'),()=>api.delete(c.name,c.serial),true)));
                if(writable) ops.push(button(c.revoked?_('Retry synchronization'):_('Revoke'),()=>{
                    const input=E('input',{class:'cbi-input-text',placeholder:c.name});
                    modal(c.revoked?_('Synchronize revocations again'):_('Permanently revoke certificate'),[el('p',_('Enter %s to confirm. Existing sessions will stay connected.').format(c.name)),input],
                        c.revoked?_('Synchronize'):_('Confirm revocation'),()=>{if(input.value!==c.name) throw Error(_('Device name does not match'));return api.revoke(c.name,c.serial);},true);
                }));
                const days=Math.ceil((Date.parse(c.expires)-Date.now())/86400000);
                const matches=s=>s.name===c.name||s.name==='CN='+c.name;
                return [c.name,c.serial,c.expires,c.revoked?_('Revoked'):!c.exportable?_('No private key · Export unavailable'):c.expired?_('Expired'):days<=30?_('Expires soon'):_('Valid'),
                    !known?_('Unknown'):online.some(matches)?_('Online'):sessions.some(matches)?_('Pending'):_('Offline'),actions(...ops)];
            });
            list.replaceChildren(el('h3',_('Client certificates')),inventory.error?el('p',errors.message(inventory.error)):grid([_('Device'),_('Serial number'),_('Expires'),_('Certificate status'),_('Connection'),_('Actions')],items));
            detail.replaceChildren(el('h3',_('Certificate and network settings')),grid([_('Setting'),_('Current value')],[
                [_('Local CRL number'),inventory.crlNumber],[_('Next update due'),inventory.nextUpdate],[_('Server'),inventory.host],[_('CA validity'),inventory.caExpiry],
                [_('Server certificate validity'),inventory.serverExpiry],[_('Address pool'),state.pool],['VPN DNS',state.dns]]),
                el('h4','CA SHA-256'),el('pre',inventory.fingerprint),el('h4',_('Router revocation list')),el('pre',state.crl),
                el('h4',_('Certificate operations · UTC')),el('pre',(inventory.events||[]).slice().reverse().join('\n')||_('No records')),
                el('h4',_('PKI operations and errors · System log')),
                button(failuresOnly?_('Show all records'):_('Show failures only'),()=>{failuresOnly=!failuresOnly;draw();}),
                el('pre',(state.audit||'').split('\n').filter(line=>!failuresOnly||/result=failed|check failed/.test(line)).reverse().join('\n').trim()||_('No records')),
                el('h4',_('Recent connections · Router time')),el('pre',state.log||_('No records')));
            for(const pre of detail.querySelectorAll('pre')) pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:18rem;overflow:auto';
            banner.replaceChildren(el('small',_('Updated at %s · Refreshes every 5 seconds · Pending sessions excluded').format(new Date().toLocaleTimeString())));
            if(state.pending) banner.append(el('p',_('CRL loading is unconfirmed. Revoked certificates may still work. The maintenance service will retry.'),{class:'alert-message warning'}));
        }
        const tools=[button(_('Refresh'),()=>refresh().catch(warn))];
        if(writable && inventory.initialized===false) tools.push(button(_('Initialize local CA'),()=>{
            const host=E('input',{placeholder:_('Domain or static public IPv4 address'),class:'cbi-input-text'});
            modal(_('Initialize a new CA'),[el('p',_('This creates certificates only. Configure networking in the setup wizard first. For migration, import the existing CA offline before creating any certificates.')),host],_('Create CA and server certificate'),()=>api.init(host.value.trim()),false,true);
        }));
        if(writable && inventory.initialized===false) tools.push(button(_('Offline migration or recovery'),async()=>{
            try {
                const v=check(await api.inspect());
                modal(_('Confirm offline import'),[el('p',_('Stop changes at the original issuer and check that the revocation list is complete and current. Remove temporary files after import.')),
                    el('p',v.host+' · CRL #'+v.crlNumber+' · '+_('Devices: %s').format(Array.isArray(v.clients) ? v.clients.length : v.clients)),
                    el('p','CA SHA-256 '+v.fingerprint,{style:'overflow-wrap:anywhere'}),
                    grid([_('Device'),_('Serial number'),_('Status')],(Array.isArray(v.clients)?v.clients:[]).map(c=>[c.name,c.serial,c.revoked?_('Revoked'):c.exportable?_('Exportable'):_('No private key')]))],
                    _('Confirm import'),()=>api.apply(v.digest),true,true);
            }catch(e){warn(_('Place the offline bundle in /tmp/ike-pki-import/bundle first.')+e.message);}
        }));
        if(writable && inventory.initialized) tools.push(button(_('Refresh CRL'),()=>modal(_('Check and load CRL'),[el('p',_('Automatically renew when fewer than two days remain.'))],_('Load'),()=>api.refresh())),button(_('Server certificate'),()=>{
            const host=E('input',{value:inventory.host,class:'cbi-input-text'}),months=term();
            const impact=el('p','',{'aria-live':'polite'});
            function updateImpact() {
                const next=host.value.trim();
                impact.textContent=!next ? _('Enter a domain or static public IPv4 address.') :
                    next.toLowerCase()===inventory.host.toLowerCase() ?
                    _('Server address unchanged. Existing clients need no changes.') :
                    _('Export and reinstall client profiles.');
            }
            host.addEventListener('input',updateImpact);
            updateImpact();
            modal(_('Replace server certificate'),[el('p',_('Enter a domain or static public IPv4 address.')),actions(host,el('span',_('Validity in months')),months),impact],_('Confirm replacement'),()=>api.server(host.value.trim(),inventory.serverSerial,+months.value),true);
        }),button(_('Add device'),()=>issue(),'cbi-button-positive'),button(_('Encrypted backup'),()=>modal(_('Back up all protocols'),
            [el('p',_('The encrypted backup includes all three protocols, certificates, private keys, PSKs, accounts and permissions. Save the recovery key now. It is shown only once.'))],_('Create encrypted backup'),()=>api.backup())));
        root.append(el('h2',_('IKEv2 VPN management')),actions(...tools),banner);
        if(!secure)root.append(el('p',_('Read-only HTTP session. Sign in to LuCI over HTTPS to manage certificates.')));
        root.append(status,list,detail);
        draw();
        let polling=false;
        const tick=async()=>{
            if(busy||polling||document.hidden||!root.isConnected||root.closest('[hidden]'))return;
            polling=true;
            try{await refresh(false);}
            catch(e){state.rows=null;draw();banner.replaceChildren(text(_('Status refresh failed. Check your login.')));}
            finally{polling=false;}
        };
        poll.add(tick,5);
        document.addEventListener('visibilitychange',tick);
        root.addEventListener('ike-show',tick);
        return root;
    }
});
