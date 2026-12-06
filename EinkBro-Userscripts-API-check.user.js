// ==UserScript==
// @name         EinkBro Userscripts API Check
// @namespace    https://github.com/V-Lipset/ao3-chinese
// @version      0.1
// @description  快速检查 AO3 页面中的 Userscripts API，并手动测试请求、通知和下载。
// @match        https://archiveofourown.org/*
// @match        https://archiveofourown.gay/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_notification
// @grant        GM_getResourceURL
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_download
// @grant        GM_info
// @resource     testIcon https://raw.githubusercontent.com/V-Lipset/ao3-chinese/main/assets/AOT.png
// @connect      translate.googleapis.com
// ==/UserScript==

(() => {
	'use strict';
	if (window.__einkApiCheck) return;
	window.__einkApiCheck = true;

	const names = ['GM_getValue', 'GM_setValue', 'GM_deleteValue', 'GM_xmlhttpRequest', 'GM_addStyle',
		'GM_registerMenuCommand', 'GM_unregisterMenuCommand', 'GM_notification', 'GM_getResourceURL',
		'GM_addValueChangeListener', 'GM_removeValueChangeListener', 'GM_download', 'GM_info'];
	// Some managers expose GM_* as sandbox globals without adding them to window/globalThis.
	// Reference each identifier directly so the check does not report false negatives.
	const get = name => {
		switch (name) {
			case 'GM_getValue': return typeof GM_getValue === 'function' ? GM_getValue : undefined;
			case 'GM_setValue': return typeof GM_setValue === 'function' ? GM_setValue : undefined;
			case 'GM_deleteValue': return typeof GM_deleteValue === 'function' ? GM_deleteValue : undefined;
			case 'GM_xmlhttpRequest': return typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : undefined;
			case 'GM_addStyle': return typeof GM_addStyle === 'function' ? GM_addStyle : undefined;
			case 'GM_registerMenuCommand': return typeof GM_registerMenuCommand === 'function' ? GM_registerMenuCommand : undefined;
			case 'GM_unregisterMenuCommand': return typeof GM_unregisterMenuCommand === 'function' ? GM_unregisterMenuCommand : undefined;
			case 'GM_notification': return typeof GM_notification === 'function' ? GM_notification : undefined;
			case 'GM_getResourceURL': return typeof GM_getResourceURL === 'function' ? GM_getResourceURL : undefined;
			case 'GM_addValueChangeListener': return typeof GM_addValueChangeListener === 'function' ? GM_addValueChangeListener : undefined;
			case 'GM_removeValueChangeListener': return typeof GM_removeValueChangeListener === 'function' ? GM_removeValueChangeListener : undefined;
			case 'GM_download': return typeof GM_download === 'function' ? GM_download : undefined;
			case 'GM_info': return typeof GM_info === 'undefined' ? undefined : GM_info;
			default: return undefined;
		}
	};
	const key = `eink_api_test_${Date.now()}`;

	const style = get('GM_addStyle');
	if (style) style('#eink-api-test{position:fixed;z-index:2147483647;right:8px;bottom:8px;max-width:340px;max-height:70vh;overflow:auto;padding:10px;border:2px solid #000;background:#fff;color:#000;font:14px sans-serif}#eink-api-test button{padding:6px;margin:3px}#eink-api-test li{overflow-wrap:anywhere}');
	else { const s = document.createElement('style'); s.textContent = '#eink-api-test{position:fixed;z-index:2147483647;right:8px;bottom:8px;padding:10px;background:white;color:black;border:2px solid black}'; document.head.append(s); }

	const box = document.createElement('section');
	box.id = 'eink-api-test';
	box.innerHTML = '<b>EinkBro API 检查</b><ul></ul><button data-test="request">实际请求</button><button data-test="listener">值监听</button><button data-test="resource">资源 URL</button><button data-test="notify">通知</button><button data-test="download">下载</button><button data-test="menu">菜单</button><button data-test="close">关闭</button><pre></pre>';
	(document.body || document.documentElement).append(box);
	const list = box.querySelector('ul'), log = box.querySelector('pre');
	const say = text => { log.textContent = `${text}\n${log.textContent}`; };
	const row = (name, ok, note = '') => {
		let li = list.querySelector(`[data-name="${name}"]`);
		if (!li) { li = document.createElement('li'); li.dataset.name = name; list.append(li); }
		li.textContent = `${name}: ${ok ? '可用' : '不可用'}${note ? `（${note}）` : ''}`;
	};

	for (const name of names) row(name, name === 'GM_info' ? !!get(name) : typeof get(name) === 'function', '存在性检查');
	try {
		if (!get('GM_getValue') || !get('GM_setValue')) throw Error('缺少读/写 API');
		get('GM_setValue')(key, 'ok');
		const ok = get('GM_getValue')(key) === 'ok';
		row('GM_getValue / GM_setValue', ok, '写入后读回');
		if (get('GM_deleteValue')) { get('GM_deleteValue')(key); row('GM_deleteValue', get('GM_getValue')(key) == null, '删除后读回'); }
	} catch (e) { row('GM_getValue / GM_setValue', false, e.message); }

	box.addEventListener('click', async e => {
		const test = e.target.dataset.test;
		try {
			if (test === 'request') {
				if (!get('GM_xmlhttpRequest')) throw Error('API 不存在');
				say('发起 Google 翻译接口请求…');
				get('GM_xmlhttpRequest')({ method: 'GET', timeout: 12000,
					url: 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=hello',
				onload: r => { row('GM_xmlhttpRequest', r.status >= 200 && r.status < 300, `HTTP ${r.status}`); say(`响应：${String(r.responseText).slice(0, 160)}`); },
				onerror: () => { row('GM_xmlhttpRequest', false, '请求失败'); say('请求失败'); },
				ontimeout: () => { row('GM_xmlhttpRequest', false, '12 秒超时'); say('请求超时'); } });
			}
			if (test === 'listener') {
				if (!get('GM_addValueChangeListener') || !get('GM_setValue')) throw Error('监听/写入 API 不存在');
				const testKey = `${key}_listener`;
				const changed = new Promise(resolve => {
					const timer = setTimeout(() => resolve(false), 1500);
					const id = get('GM_addValueChangeListener')(testKey, (_k, _old, _next, remote) => { clearTimeout(timer); resolve({ id, remote }); });
					get('GM_setValue')(testKey, 'changed');
					setTimeout(() => { if (get('GM_removeValueChangeListener')) get('GM_removeValueChangeListener')(id); if (get('GM_deleteValue')) get('GM_deleteValue')(testKey); }, 1600);
				});
				const result = await changed;
				row('GM_addValueChangeListener', !!result, result ? `本标签页回调，remote=${result.remote}` : '未收到回调');
				row('GM_removeValueChangeListener', !!get('GM_removeValueChangeListener'), '仅检查存在性');
				say('值监听测试完成；本标签页回调不等于跨标签页同步验证');
			}
			if (test === 'resource') {
				if (!get('GM_getResourceURL')) throw Error('API 不存在');
				const url = get('GM_getResourceURL')('testIcon');
				row('GM_getResourceURL', !!url, url ? String(url).slice(0, 90) : '返回空值');
			}
			if (test === 'notify') {
				if (!get('GM_notification')) throw Error('API 不存在');
				get('GM_notification')({ title: 'EinkBro API 检查', text: '通知测试', timeout: 3000 });
				say('已调用通知，请确认设备是否显示');
			}
			if (test === 'download') {
				if (!get('GM_download')) throw Error('API 不存在');
				const url = URL.createObjectURL(new Blob(['EinkBro API test'], { type: 'text/plain' }));
				get('GM_download')({ url, name: 'einkbro-api-test.txt', onload: () => { row('GM_download', true, '下载成功'); URL.revokeObjectURL(url); }, onerror: () => { row('GM_download', false, '下载失败'); URL.revokeObjectURL(url); } });
				say('已调用 GM_download，请确认下载结果');
			}
			if (test === 'menu') {
				if (!get('GM_registerMenuCommand')) throw Error('注册 API 不存在');
				const id = get('GM_registerMenuCommand')('EinkBro API 测试菜单', () => say('菜单项已点击'));
				row('GM_registerMenuCommand', true, `已调用，ID=${String(id)}`);
				if (get('GM_unregisterMenuCommand') && id !== undefined) { get('GM_unregisterMenuCommand')(id); row('GM_unregisterMenuCommand', true, '已调用'); }
				say('菜单命令已注册并尝试注销；要验证菜单 UI，请在管理器菜单中另行确认');
			}
			if (test === 'close') box.remove();
		} catch (err) { say(`${test} 测试异常：${err.message || err}`); }
	});

	say('静态能力已列出；网络、通知和下载请按需点击测试。');
})();
