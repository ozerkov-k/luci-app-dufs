'use strict';
'require form';
'require poll';
'require rpc';
'require ui';
'require uci';
'require view';

var callServiceList = rpc.declare({
	object: 'service',
	method: 'list',
	params: ['name'],
	expect: { '': {} }
});

var callInitAction = rpc.declare({
	object: 'luci',
	method: 'setInitAction',
	params: ['name', 'action'],
	expect: { result: false }
});

function getMainSection() {
	var sections = uci.sections('dufs', 'dufs');
	return sections && sections.length ? sections[0] : {};
}

function getMainSectionName() {
	var cfg = getMainSection();
	return cfg && cfg['.name'] ? cfg['.name'] : null;
}

function isFlagEnabled(value) {
	return value === true || value === 1 || value === '1' || value === 'true';
}

function syncInitState(enabled) {
	var actions = enabled ? ['enable', 'restart'] : ['disable', 'stop'];

	return actions.reduce(function(promise, action) {
		return promise.then(function() {
			return L.resolveDefault(callInitAction('dufs', action), null);
		});
	}, Promise.resolve());
}

function exportConfigData() {
	var cfg = getMainSection();
	var data = {};

	Object.keys(cfg || {}).forEach(function(key) {
		if (key.charAt(0) === '.')
			return;
		data[key] = cfg[key];
	});

	return data;
}

function parseBackupText(text) {
	var data = JSON.parse(text);

	if (!data || typeof data !== 'object' || Array.isArray(data))
		throw new Error(_('The contents of the backup file are invalid.'));

	/* Backward-compatible with the previous {format,version,config} structure */
	if (data.config && typeof data.config === 'object' && !Array.isArray(data.config))
		return data.config;

	return data;
}

function buildBackupFilename() {
	var now = new Date();
	var parts = [
		now.getFullYear(),
		('0' + (now.getMonth() + 1)).slice(-2),
		('0' + now.getDate()).slice(-2),
		'-',
		('0' + now.getHours()).slice(-2),
		('0' + now.getMinutes()).slice(-2),
		('0' + now.getSeconds()).slice(-2)
	];

	return 'dufs-config-' + parts.join('') + '.json';
}

function downloadTextFile(filename, content) {
	var blob = new Blob([content], { type: 'application/json;charset=utf-8' });
	var url = window.URL.createObjectURL(blob);
	var link = E('a', {
		href: url,
		download: filename,
		style: 'display:none'
	});

	document.body.appendChild(link);
	link.click();
	window.setTimeout(function() {
		window.URL.revokeObjectURL(url);
		if (link.parentNode)
			link.parentNode.removeChild(link);
	}, 0);
}

function readFileAsText(file) {
	return new Promise(function(resolve, reject) {
		var reader = new FileReader();

		reader.onload = function() {
			resolve(String(reader.result || ''));
		};
		reader.onerror = function() {
			reject(new Error(_('Unable to read the selected file')));
		};
		reader.readAsText(file);
	});
}

function stageImportedConfig(importedConfig) {
	var sectionName = getMainSectionName();
	var cfg = getMainSection();

	if (!sectionName)
		return Promise.reject(new Error(_('The “dufs” configuration section was not found.')));

	if (typeof uci.unset === 'function') {
		Object.keys(cfg || {}).forEach(function(key) {
			if (key.charAt(0) === '.')
				return;
			uci.unset('dufs', sectionName, key);
		});
	}

	Object.keys(importedConfig || {}).forEach(function(key) {
		var value = importedConfig[key];
		var listValue;

		if (key.charAt(0) === '.')
			return;
		if (value === null || value === undefined)
			return;
		if (Array.isArray(value)) {
			listValue = value.map(function(item) {
				return String(item === null || item === undefined ? '' : item).trim();
			}).filter(function(item) {
				return item.length > 0;
			});
			if (listValue.length > 0)
				uci.set('dufs', sectionName, key, listValue);
			return;
		}
		if (typeof value === 'object')
			return;
		if (value === true)
			value = '1';
		else if (value === false)
			value = '0';
		else
			value = String(value);
		if (value !== '')
			uci.set('dufs', sectionName, key, value);
	});

	return Promise.resolve(uci.save());
}

function getServiceStatus() {
	return L.resolveDefault(callServiceList('dufs'), {}).then(function(res) {
		var instances = {};
		var name;

		try {
			instances = res.dufs.instances || {};
		} catch (e) {}

		for (name in instances) {
			if (instances[name] && instances[name].running)
				return true;
		}

		return false;
	});
}

function normalizePathPrefix(pathPrefix) {
	var value = String(pathPrefix || '').trim();

	if (!value)
		return '';

	if (value.charAt(0) !== '/')
		value = '/' + value;

	value = value.replace(/\/+$/, '');
	return value;
}

function getHostForURL() {
	var host = window.location.hostname || '127.0.0.1';

	if (host.indexOf(':') !== -1 && host.charAt(0) !== '[')
		host = '[' + host + ']';

	return host;
}

function buildBaseURL(cfg) {
	var scheme = (cfg.tls_cert && cfg.tls_key) ? 'https' : 'http';
	var host = getHostForURL();
	var port = String(cfg.port || '5000');
	var prefix = normalizePathPrefix(cfg.path_prefix);

	return String.format('%s://%s:%s%s/', scheme, host, port, prefix);
}

function buildHealthURL(cfg) {
	var scheme = (cfg.tls_cert && cfg.tls_key) ? 'https' : 'http';
	var host = getHostForURL();
	var port = String(cfg.port || '5000');
	var prefix = normalizePathPrefix(cfg.path_prefix);

	return String.format('%s://%s:%s%s/__dufs__/health', scheme, host, port, prefix);
}

function requestWithTimeout(url, options, timeoutMs) {
	var timer = null;

	return Promise.race([
		fetch(url, options),
		new Promise(function(resolve, reject) {
			timer = window.setTimeout(function() {
				reject(new Error('timeout'));
			}, timeoutMs);
		})
	]).then(function(res) {
		if (timer !== null)
			window.clearTimeout(timer);

		return res;
	}, function(err) {
		if (timer !== null)
			window.clearTimeout(timer);

		throw err;
	});
}

function requestHealthJSON(url) {
	if (typeof fetch !== 'function')
		return Promise.resolve({ healthy: null, reason: 'fetch_unavailable' });

	return requestWithTimeout(url, {
		method: 'GET',
		cache: 'no-store',
		credentials: 'omit',
		mode: 'cors'
	}, 3000).then(function(res) {
		if (!res.ok)
			return { healthy: false, reason: 'http_' + res.status };

		return res.json().then(function(data) {
			if (data && data.status === 'OK')
				return { healthy: true, reason: 'ok' };

			return { healthy: false, reason: 'invalid_payload' };
		}, function() {
			return { healthy: false, reason: 'invalid_json' };
		});
	}, function(err) {
		if (err && err.message === 'timeout')
			return { healthy: false, reason: 'timeout' };

		return { healthy: false, reason: 'request_error' };
	});
}

function probeHealthOpaque(url) {
	if (typeof fetch !== 'function')
		return Promise.resolve(false);

	return requestWithTimeout(url, {
		method: 'GET',
		cache: 'no-store',
		credentials: 'omit',
		mode: 'no-cors'
	}, 3000).then(function() {
		return true;
	}, function() {
		return false;
	});
}

function getHealthStatus(cfg) {
	var healthURL = buildHealthURL(cfg);
	var corsEnabled = isFlagEnabled(cfg.enable_cors);

	return requestHealthJSON(healthURL).then(function(status) {
		var reason = status.reason || '';

		if (status.healthy === true ||
			corsEnabled ||
			reason.indexOf('http_') === 0 ||
			reason === 'invalid_json' ||
			reason === 'invalid_payload' ||
			reason === 'fetch_unavailable')
			return { url: healthURL, healthy: status.healthy, reason: reason };

		return probeHealthOpaque(healthURL).then(function(reachable) {
			if (reachable)
				return { url: healthURL, healthy: null, reason: 'opaque' };

			return { url: healthURL, healthy: false, reason: reason };
		});
	});
}

function reasonToText(reason) {
	if (!reason || reason === 'ok')
		return _('Normal');
	if (reason === 'service_stopped')
		return _('The service is not running');
	if (reason === 'timeout')
		return _('Request timed out');
	if (reason === 'request_error')
		return _('Request failed (possibly due to network unavailability or browser cross-domain restrictions)');
	if (reason === 'invalid_json')
		return _('The response is not valid JSON');
	if (reason === 'invalid_payload')
		return _('The response content is not “status=OK”');
	if (reason === 'opaque')
		return _('The service is accessible, but the browser cannot read the content of the cross-origin response');
	if (reason === 'fetch_unavailable')
		return _('Your browser does not support fetch');
	if (reason.indexOf('http_') === 0)
		return _('HTTP Status Code ') + reason.substring(5);

	return reason;
}

function renderStatus(state, cfg) {
	var title;
	var detail;
	var color;
	var html;

	if (!state.running) {
		title = _('Not running ');
		detail = _('The dufs process has not started.');
		color = 'red';
	} else if (state.healthy === true) {
		title = _('Running (Healthy) ');
		detail = _('Health check passed.');
		color = 'green';
	} else if (state.healthy === null) {
		title = _('Running (Status Unknown) ');
		detail = reasonToText(state.reason);
		color = '#d48806';
	} else {
		title = _('Running (Health Issue) ');
		detail = reasonToText(state.reason);
		color = '#d48806';
	}

	html = String.format('<em><span style="color:%s"><strong>%s</strong></span></em>', color, title);
	html += String.format('<span style="margin-left:8px;">%s</span>', detail);

	if (state.running) {
		html += String.format(
			'&#160;<a class="btn cbi-button" href="%s" target="_blank" rel="noreferrer noopener">%s</a>',
			state.webURL,
			_('Open the Web Interface')
		);
	}

	html += String.format(
		'<div class="cbi-value-description">%s <code>%s</code></div>',
		_('Health Check URL:'),
		state.healthURL
	);

	if (state.running && !isFlagEnabled(cfg.enable_cors)) {
		html += String.format(
			'<div class="cbi-value-description">%s</div>',
			_('Note: When CORS is not enabled, cross-port scenarios may only be able to determine "reachability" and may not be able to read the content of the health response.')
		);
	}

	return html;
}

return view.extend({
	load: function() {
		return uci.load('dufs');
	},

	handleSaveApply: function(ev, mode) {
		return Promise.resolve(this.handleSave(ev)).then(function() {
			var cfg = getMainSection();
			return syncInitState(isFlagEnabled(cfg.enabled));
		}).then(function() {
			ui.changes.apply(mode == '0');
		});
	},

	render: function() {
		var m, s, o;

		m = new form.Map(
			'dufs',
			_('WebDAV Shares'),
			_('A lightweight WebDAV file share server. We recommend configuring access control and the listening port before starting the service.')
		);

		s = m.section(form.TypedSection);
		s.anonymous = true;
		s.addremove = false;
		s.render = function() {
			var updateStatus = function() {
				var cfg = getMainSection();

				return L.resolveDefault(getServiceStatus(), false).then(function(isRunning) {
					if (!isRunning) {
						return {
							running: false,
							healthy: false,
							reason: 'service_stopped',
							webURL: buildBaseURL(cfg),
							healthURL: buildHealthURL(cfg)
						};
					}

					return L.resolveDefault(getHealthStatus(cfg), {
						url: buildHealthURL(cfg),
						healthy: false,
						reason: 'request_error'
					}).then(function(health) {
						return {
							running: true,
							healthy: health.healthy,
							reason: health.reason,
							webURL: buildBaseURL(cfg),
							healthURL: health.url
						};
					});
				}).then(function(state) {
					var view = document.getElementById('dufs_service_status');
					if (view)
						view.innerHTML = renderStatus(state, cfg);
				});
			};

			updateStatus();
			poll.add(updateStatus, 5);

			return E('div', { class: 'cbi-section' }, [
				E('p', { id: 'dufs_service_status' }, _('Retrieving service status...'))
			]);
		};

		s = m.section(form.TypedSection);
		s.anonymous = true;
		s.addremove = false;
		s.render = function() {
			var exportBtn;
			var importBtn;
			var fileInput;
			var resultLine = E('p', { class: 'cbi-value-description' }, '');
			var setResult = function(text, isError) {
				resultLine.textContent = text || '';
				resultLine.style.color = isError ? '#cf1322' : '#237804';
			};
			var setBusy = function(isBusy) {
				exportBtn.disabled = isBusy;
				importBtn.disabled = isBusy;
			};

			fileInput = E('input', {
				type: 'file',
				accept: '.json,application/json',
				style: 'display:none'
			});

			exportBtn = E('button', {
				class: 'btn cbi-button cbi-button-action',
				style: 'margin-right:8px;',
				click: function(ev) {
					var payload;

					ev.preventDefault();

					try {
						payload = JSON.stringify(exportConfigData(), null, 2) + '\n';
						downloadTextFile(buildBackupFilename(), payload);
						setResult(_('The dufs configuration file has been exported.'), false);
					} catch (err) {
						setResult(_('Export failed: ') + (err && err.message ? err.message : _('Unknown error')), true);
					}
				}
			}, [ _('Export Configuration') ]);

			importBtn = E('button', {
				class: 'btn cbi-button cbi-button-action',
				click: function(ev) {
					ev.preventDefault();
					fileInput.click();
				}
			}, [ _('Import Configuration') ]);

			fileInput.addEventListener('change', function() {
				var file = fileInput.files && fileInput.files[0];

				if (!file)
					return;

				setBusy(true);
				setResult(_('Importing configuration...'), false);

				readFileAsText(file).then(function(content) {
					return stageImportedConfig(parseBackupText(content));
				}).then(function() {
					setResult(_('Import successful. Please click "Save and Apply."'), false);
					window.setTimeout(function() {
						window.location.reload();
					}, 300);
				}, function(err) {
					setResult(_('Import failed: ') + (err && err.message ? err.message : _('Unknown error')), true);
				}).then(function() {
					setBusy(false);
					fileInput.value = '';
				});
			});

			return E('div', { class: 'cbi-section' }, [
				E('h3', {}, _('Configuration Backup & Restore')),
				E('p', { class: 'cbi-value-description' }, _('Export the current dufs configuration to a JSON file, or import and overwrite the current page configuration.')),
				E('div', { class: 'cbi-value-field', style: 'margin-top:8px;margin-bottom:8px;' }, [
					exportBtn,
					importBtn,
					fileInput
				]),
				resultLine
			]);
		};

		s = m.section(form.TypedSection, 'dufs', _('Basic Settings'));
		s.anonymous = true;
		s.addremove = false;

		o = s.option(
			form.Flag,
			'enabled',
			_('Enable Service'),
			_('Whether to start the dufs service. It is disabled by default to prevent file directories from being exposed immediately after installation.')
		);
		o.rmempty = false;

		o = s.option(
			form.Value,
			'serve_path',
			_('Shared Directory'),
			_('dufs: The root directory accessible to external users. It is recommended to specify an absolute path, such as /mnt.')
		);
		o.placeholder = '/mnt';
		o.rmempty = false;
		o.validate = function(section_id, value) {
			if (!value || value.charAt(0) !== '/')
				return _('The shared directory must be an absolute path (starting with /).');
			return true;
		};

		o = s.option(
			form.DynamicList,
			'bind',
			_('Listening Address'),
			_('You can add multiple listening addresses, such as 127.0.0.1, 192.168.1.1, or ::1.')
		);
		o.placeholder = '127.0.0.1';

		o = s.option(
			form.Value,
			'port',
			_('Listening Port'),
			_('HTTP service port; the default is 5000.')
		);
		o.datatype = 'port';
		o.placeholder = '5000';
		o.rmempty = false;

		o = s.option(
			form.Value,
			'path_prefix',
			_('URL prefix'),
			_('Used to mount dufs to a subpath (such as /files). Leave blank to use the root path.')
		);
		o.placeholder = '/dufs';
		o.validate = function(section_id, value) {
			if (!value)
				return true;
			if (value.charAt(0) !== '/')
				return _('URL prefixes must begin with /');
			return true;
		};

		o = s.option(
			form.DynamicList,
			'hidden',
			_('Rules for Hidden Files/Paths'),
			_('Once configured, matching items will be hidden. Wildcards are supported, such as *.log and private/*.')
		);
		o.placeholder = '*.log';

		o = s.option(
			form.DynamicList,
			'auth',
			_('Authentication Rules'),
			_('Format: username:password@path:permissions, for example, admin:admin@/:rw. Common permissions include ro (read-only) or rw (read-write). For anonymous access, use @/path, for example, @/public:ro.')
		);
		o.placeholder = 'admin:admin@/:rw';

		o = s.option(
			form.Flag,
			'allow_all',
			_('Allow all operations'),
			_('Once enabled, this allows uploads, deletions, searches, symbolic links, packaged downloads, and hash queries simultaneously.')
		);
		o.default = o.disabled;

		o = s.option(form.Flag, 'allow_upload', _('Uploads allowed'), _('Allows file uploads via the web page.'));
		o.default = o.disabled;
		o.depends('allow_all', '0');

		o = s.option(form.Flag, 'allow_delete', _('Allow deletion'), _('Allows files or directories to be deleted via the web interface.'));
		o.default = o.disabled;
		o.depends('allow_all', '0');

		o = s.option(form.Flag, 'allow_search', _('Allow Search'), _('Allows users to search for filenames on the webpage.'));
		o.default = o.disabled;
		o.depends('allow_all', '0');

		o = s.option(form.Flag, 'allow_symlink', _('Allow symbolic links'), _('Allow access to/creation of symbolic links (treated according to dufs behavior).'));
		o.default = o.disabled;
		o.depends('allow_all', '0');

		o = s.option(form.Flag, 'allow_archive', _('Allow bundled downloads'), _('Allows directories to be packaged into compressed files for download.'));
		o.default = o.disabled;
		o.depends('allow_all', '0');

		o = s.option(form.Flag, 'allow_hash', _('Allow hash queries'), _('Allows querying file hashes (such as SHA256).'));
		o.default = o.disabled;
		o.depends('allow_all', '0');

		o = s.option(
			form.Flag,
			'enable_cors',
			_('Enable CORS'),
			_('Allow cross-domain access. Enable this only when cross-domain access is truly necessary to avoid expanding the attack surface.')
		);
		o.default = o.disabled;

		o = s.option(
			form.Flag,
			'render_index',
			_('Prioritize rendering index.html'),
			_('If an `index.html` file exists in the directory, that file is returned first.')
		);
		o.default = o.disabled;

		o = s.option(
			form.Flag,
			'render_try_index',
			_('Fallback to index.html'),
			_('If the requested path does not exist, attempt to return the index.html file in the same directory. This is commonly used for front-end route fallback.')
		);
		o.default = o.disabled;

		o = s.option(
			form.Flag,
			'render_spa',
			_('Single-Page Application (SPA)'),
			_('Unknown paths are uniformly redirected to the entry page, making this suitable for front-end single-page applications.')
		);
		o.default = o.disabled;

		o = s.option(
			form.Value,
			'assets',
			_('Static Resources Directory'),
			_('Custom front-end resource directory; typically, enter an absolute path, such as /www/dufs-assets.')
		);
		o.placeholder = '/www/dufs-assets';
		o.validate = function(section_id, value) {
			if (!value)
				return true;
			if (value.charAt(0) !== '/')
				return _('The directory for static resources must be an absolute path (starting with /).');
			return true;
		};

		o = s.option(
			form.Value,
			'log_format',
			_('Log Format'),
			_('Customize the access log format, such as $remote_addr "$request" $status.')
		);
		o.placeholder = '$remote_addr "$request" $status';

		o = s.option(
			form.Value,
			'log_file',
			_('Log Files'),
			_('Logs are written to the specified file. If left blank, logs are written to the system logs (stdout/stderr).')
		);
		o.placeholder = '/var/log/dufs.log';
		o.validate = function(section_id, value) {
			if (!value)
				return true;
			if (value.charAt(0) !== '/')
				return _('The log file path must be an absolute path (starting with /).');
			return true;
		};

		o = s.option(
			form.ListValue,
			'compress',
			_('Compression Level'),
			_('Control the transmission compression level. Higher compression saves more bandwidth but increases the router\'s CPU load.')
		);
		o.value('none', _('None'));
		o.value('low', _('Low'));
		o.value('medium', _('Medium'));
		o.value('high', _('High'));
		o.default = 'low';

		o = s.option(
			form.Value,
			'tls_cert',
			_('TLS Certificate Path'),
			_('The certificate file (PEM) required to enable HTTPS. Must be configured together with the private key.')
		);
		o.placeholder = '/etc/dufs/cert.pem';
		o.validate = function(section_id, value) {
			if (!value)
				return true;
			if (value.charAt(0) !== '/')
				return _('The TLS certificate path must be an absolute path (starting with /).');
			return true;
		};

		o = s.option(
			form.Value,
			'tls_key',
			_('TLS Private Key Path'),
			_('The private key file (PEM) required to enable HTTPS. Must be configured along with the certificate.')
		);
		o.placeholder = '/etc/dufs/key.pem';
		o.validate = function(section_id, value) {
			if (!value)
				return true;
			if (value.charAt(0) !== '/')
				return _('The TLS private key path must be an absolute path (starting with /).');
			return true;
		};

		o = s.option(
			form.Value,
			'user',
			_('Run as User'),
			_('The user under which the process runs. It is recommended to use a user with low privileges and avoid using root for extended periods.')
		);
		o.placeholder = 'root';
		o.rmempty = false;

		o = s.option(
			form.Value,
			'group',
			_('Run as Group'),
			_('The user group under which the process runs. This should be consistent with the user\'s permission policy.')
		);
		o.placeholder = 'root';
		o.rmempty = false;

		o = s.option(
			form.DynamicList,
			'extra_args',
			_('Additional Parameters'),
			_('Add this to the dufs startup command as is. Use it only after confirming the meaning of the parameters to avoid conflicts with the configuration above.')
		);
		o.placeholder = '--allow-upload';

		return m.render();
	}
});
