'use strict';
'require form';
'require poll';
'require rpc';
'require uci';
'require view';

const callServiceList = rpc.declare({
	object: 'service',
	method: 'list',
	params: ['name'],
	expect: { '': {} }
});

const KEY_LENGTHS = {
	'2022-blake3-aes-128-gcm': 16,
	'2022-blake3-aes-256-gcm': 32,
	'2022-blake3-chacha20-poly1305': 32
};

function getServiceStatus() {
	return L.resolveDefault(callServiceList('ss-home'), {}).then((res) => {
		try {
			return !!res['ss-home']['instances']['ss-home']['running'];
		} catch (e) {
			return false;
		}
	});
}

function generateKey(method) {
	const bytes = new Uint8Array(KEY_LENGTHS[method] || 16);
	window.crypto.getRandomValues(bytes);
	return btoa(String.fromCharCode.apply(null, bytes));
}

function base64Length(str) {
	try {
		return atob(str).length;
	} catch (e) {
		return -1;
	}
}

function ipToInt(ip) {
	return ip.split('.').reduce((acc, oct) => ((acc << 8) | (+oct & 255)) >>> 0, 0);
}

function intToIp(n) {
	return [ n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255 ].join('.');
}

function maskToPrefix(mask) {
	let n = ipToInt(mask), bits = 0;
	while (n & 0x80000000) {
		bits++;
		n = (n << 1) >>> 0;
	}
	return bits;
}

/* Network CIDR of the "lan" interface, e.g. 192.168.1.0/24 */
function getLanCidr() {
	let addr = uci.get('network', 'lan', 'ipaddr');
	if (Array.isArray(addr))
		addr = addr[0];
	if (!addr || !/^\d+\.\d+\.\d+\.\d+/.test(addr))
		return null;

	let [ ip, prefix ] = addr.split('/');
	prefix = (prefix != null) ? +prefix : maskToPrefix(uci.get('network', 'lan', 'netmask') || '255.255.255.0');
	if (!(prefix >= 0 && prefix <= 32))
		return null;

	const mask = prefix ? (0xffffffff << (32 - prefix)) >>> 0 : 0;
	return intToIp((ipToInt(ip) & mask) >>> 0) + '/' + prefix;
}

function buildSsUri(method, password, host, port) {
	if (!method || !password || !host || !port)
		return '';

	/* SIP002: SS-2022 keys go percent-encoded, legacy userinfo is base64url */
	const userinfo = method.startsWith('2022-')
		? encodeURIComponent(method) + ':' + encodeURIComponent(password)
		: btoa(method + ':' + password).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
	const fmtHost = (host.indexOf(':') !== -1 && host[0] !== '[') ? '[' + host + ']' : host;

	return 'ss://' + userinfo + '@' + fmtHost + ':' + port + '#Home-SS';
}

function buildClashYaml(method, password, host, port, udp, lanCidr) {
	if (!method || !password || !host || !port)
		return '';

	const lines = [
		'proxies:',
		'  - name: "Home-SS"',
		'    type: ss',
		'    server: ' + host,
		'    port: ' + port,
		'    cipher: ' + method,
		'    password: "' + password + '"',
		'    udp: ' + (udp ? 'true' : 'false')
	];

	if (lanCidr)
		lines.push('', 'rules:', '  - IP-CIDR,' + lanCidr + ',Home-SS,no-resolve');

	return lines.join('\n');
}

function copyText(text, btn) {
	const done = () => {
		const old = btn.textContent;
		btn.textContent = _('Copied!');
		setTimeout(() => { btn.textContent = old; }, 1500);
	};

	if (navigator.clipboard && window.isSecureContext) {
		navigator.clipboard.writeText(text).then(done);
	}
	else {
		const ta = E('textarea', { style: 'position:absolute;left:-9999px' }, [ text ]);
		document.body.appendChild(ta);
		ta.select();
		document.execCommand('copy');
		document.body.removeChild(ta);
		done();
	}
}

return view.extend({
	load() {
		return Promise.all([
			uci.load('ss-home'),
			L.resolveDefault(uci.load('network'), null)
		]);
	},

	render() {
		let m, s, o;

		const curMethod = uci.get('ss-home', 'config', 'method') || '2022-blake3-aes-128-gcm';
		const curPass = uci.get('ss-home', 'config', 'password') || '';
		const curHost = uci.get('ss-home', 'config', 'host') || '';
		const curPort = uci.get('ss-home', 'config', 'port') || '38443';
		const curUdp = (uci.get('ss-home', 'config', 'mode') || 'tcp_and_udp') !== 'tcp_only';
		const lanCidr = getLanCidr();

		m = new form.Map('ss-home', _('SS Home'),
			_('Run a Shadowsocks-rust server on this router so remote devices can reach the home LAN and use this router as their internet exit. The listening port is opened in the WAN zone automatically while the service runs.'));

		s = m.section(form.TypedSection);
		s.anonymous = true;
		s.render = function() {
			poll.add(() => getServiceStatus().then((running) => {
				const el = document.getElementById('ss_home_status');
				if (!el)
					return;
				el.replaceChildren(running
					? E('em', { style: 'color:green' }, [ E('strong', {}, _('RUNNING')), ' ([::]:%s, %s)'.format(curPort, curMethod) ])
					: E('em', { style: 'color:red' }, [ E('strong', {}, _('NOT RUNNING')) ]));
			}));

			return E('div', { class: 'cbi-section' }, [
				E('p', { id: 'ss_home_status' }, _('Collecting data...'))
			]);
		};

		s = m.section(form.NamedSection, 'config', 'ss_home', _('Server settings'));

		o = s.option(form.Flag, 'enabled', _('Enable'));
		o.rmempty = false;

		o = s.option(form.Value, 'port', _('Listen port'), _('Listens on both IPv4 and IPv6.'));
		o.datatype = 'port';
		o.default = '38443';
		o.rmempty = false;

		o = s.option(form.ListValue, 'method', _('Encryption method'),
			_('The SS-2022 methods are recommended; choose a legacy AEAD method only for old clients.'));
		o.value('2022-blake3-aes-128-gcm');
		o.value('2022-blake3-aes-256-gcm');
		o.value('2022-blake3-chacha20-poly1305');
		o.value('aes-256-gcm');
		o.value('aes-128-gcm');
		o.value('chacha20-ietf-poly1305');
		o.default = '2022-blake3-aes-128-gcm';
		o.rmempty = false;

		o = s.option(form.Value, 'password', _('Key / password'),
			_('SS-2022 methods need a Base64 key of the method\'s key length; generate a new one after changing the method.'));
		o.password = true;
		o.rmempty = false;
		o.validate = function(section_id, value) {
			const method = this.section.formvalue(section_id, 'method');
			const want = KEY_LENGTHS[method];
			if (want && base64Length(value) !== want)
				return _('Expecting a Base64 key of %d bytes').format(want);
			return true;
		};

		o = s.option(form.Button, '_genkey', _('Random key'));
		o.inputtitle = _('Generate');
		o.inputstyle = 'apply';
		o.onclick = function(ev, section_id) {
			const method = this.section.formvalue(section_id, 'method');
			const passEl = this.map.findElement('id', 'widget.cbid.ss-home.%s.password'.format(section_id));
			if (passEl) {
				passEl.value = generateKey(method);
				passEl.dispatchEvent(new Event('input', { bubbles: true }));
				passEl.dispatchEvent(new Event('change', { bubbles: true }));
			}
		};

		o = s.option(form.ListValue, 'mode', _('Transport'));
		o.value('tcp_and_udp', _('TCP and UDP'));
		o.value('tcp_only', _('TCP only'));
		o.default = 'tcp_and_udp';

		o = s.option(form.Value, 'host', _('Public host'),
			_('Domain name or IP address clients use to reach this router, e.g. a DDNS name. Only used for the import link below.'));
		o.datatype = 'host';
		o.placeholder = 'home.example.com';

		const ssUri = buildSsUri(curMethod, curPass, curHost, curPort);
		const clashYaml = buildClashYaml(curMethod, curPass, curHost, curPort, curUdp, lanCidr);

		s = m.section(form.TypedSection);
		s.anonymous = true;
		s.render = function() {
			if (!ssUri)
				return E('div', { class: 'cbi-section' }, [
					E('h3', {}, _('Client import')),
					E('p', {}, _('Set a public host and a key, then save & apply to get the import link.'))
				]);

			return E('div', { class: 'cbi-section' }, [
				E('h3', {}, _('Client import')),
				E('p', {}, _('Reflects the saved configuration; reload the page after applying changes.')),
				E('div', { class: 'cbi-value' }, [
					E('label', { class: 'cbi-value-title' }, _('ss:// link')),
					E('div', { class: 'cbi-value-field' }, [
						E('input', {
							type: 'text',
							class: 'cbi-input-text',
							style: 'width:100%;max-width:640px;font-family:monospace',
							readonly: 'readonly',
							value: ssUri
						}),
						E('div', { style: 'margin-top:8px' }, [
							E('button', {
								class: 'btn cbi-button cbi-button-action',
								type: 'button',
								click: (ev) => copyText(ssUri, ev.target)
							}, _('Copy link')),
							' ',
							E('button', {
								class: 'btn cbi-button',
								type: 'button',
								click: (ev) => copyText(clashYaml, ev.target)
							}, _('Copy Clash config'))
						])
					])
				]),
				E('div', { class: 'cbi-value' }, [
					E('label', { class: 'cbi-value-title' }, _('Clash / Mihomo')),
					E('div', { class: 'cbi-value-field' }, [
						E('pre', { style: 'max-width:640px;overflow-x:auto;padding:10px;background:rgba(128,128,128,.1);border-radius:4px' }, clashYaml)
					])
				])
			]);
		};

		return m.render();
	}
});
