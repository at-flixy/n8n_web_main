/* assets/js/app.js - Single model intake form */

const __BASE = window.__REGISTRY_PROXY_BASE__ || ''
const __APIKEY = window.__REGISTRY_PROXY_KEY__ || ''

const $ = s => document.querySelector(s)
const EL = {
	mfr: $('#manufacturer'),
	mdl: $('#model'),
	year: $('#year'),
	cat: $('#categorySelect'),
	addBtn: $('#addBtn'),
	addProdBtn: $('#addProdBtn'),
	status: $('#status') || $('#msg'),
	debug: $('#debug'),
}

function now() {
	return new Date().toLocaleTimeString()
}

function setStatus(msg, type = 'info') {
	if (EL.status) EL.status.innerHTML = `<span class="badge msg">${now()}</span> ${msg}`
	console[type === 'error' ? 'error' : 'log'](`[${type}] ${msg}`)
}

function setDebug(obj) {
	if (!EL.debug) return
	try {
		EL.debug.textContent = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2)
	} catch (err) {
		EL.debug.textContent = String(err)
	}
}

function makeKey(mfr, model, year, cat) {
	return [mfr, model, year, cat]
		.map(value =>
			String(value || '')
				.trim()
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '_')
		)
		.filter(Boolean)
		.join('_')
		.replace(/^_+|_+$/g, '')
}

async function apiGET(path) {
	const headers = __APIKEY ? { 'x-api-key': __APIKEY } : {}
	const res = await fetch(`${__BASE}${path}`, { headers })
	if (!res.ok) {
		const body = await res.text().catch(() => res.statusText)
		throw new Error(`HTTP ${res.status}: ${body}`)
	}
	return res.json()
}

function runGoogle(method, payload) {
	return new Promise((resolve, reject) => {
		try {
			google.script.run
				.withSuccessHandler(resolve)
				.withFailureHandler(reject)
				[method](payload)
		} catch (err) {
			reject(err)
		}
	})
}

async function loadCategoriesIfNeeded() {
	if (!EL.cat || EL.cat.tagName !== 'SELECT') return
	setStatus('Loading categories...')
	try {
		const data = await apiGET('/api/registry/categories')
		const cats = Array.isArray(data?.categories) ? data.categories : []
		if (!cats.length) throw new Error('No categories in Registry')
		EL.cat.innerHTML = cats.map(c => `<option value="${c}">${c}</option>`).join('')
		setStatus(`Loaded ${cats.length} categories.`)
	} catch (err) {
		setStatus('Failed to load categories', 'error')
		setDebug(err)
		EL.cat.innerHTML = '<option disabled selected>Failed to load</option>'
	}
}

async function addSingle(env = 'dev') {
	const Manufacturer = String(EL.mfr?.value || '').trim()
	const Model = String(EL.mdl?.value || '').trim()
	const Year = String(EL.year?.value || '').trim()
	const Category = String(EL.cat?.value || '').trim() || 'Tractors'

	if (!Manufacturer || !Model) {
		setStatus('Fill Manufacturer and Model', 'error')
		setDebug({ Manufacturer, Model, Year, Category })
		return
	}

	const payload = {
		Manufacturer,
		Model,
		Year,
		Category,
		Key: makeKey(Manufacturer, Model, Year, Category),
		Status: 'Pending',
		CreatedAt: new Date().toISOString(),
	}

	const method = env === 'prod' ? 'addModelProd' : 'addModel'
	setStatus(env === 'prod' ? 'Adding to PROD...' : 'Adding...')

	if (EL.addBtn) EL.addBtn.disabled = true
	try {
		const res = await runGoogle(method, payload)
		const n8nStatus = res.n8n?.ok ? ' + workflow ok' : ' + workflow skipped'
		setStatus(res.ok ? `Model added${n8nStatus}` : `Add finished${n8nStatus}`)
		setDebug(res)
		if (res.ok && env === 'dev') {
			if (EL.mfr) EL.mfr.value = ''
			if (EL.mdl) EL.mdl.value = ''
			if (EL.year) EL.year.value = ''
		}
	} catch (err) {
		setStatus('Add failed', 'error')
		setDebug(err)
	} finally {
		if (EL.addBtn) EL.addBtn.disabled = false
	}
}

;(function bindSingleButtonsOnce() {
	if (window.__ADD_SINGLE_BOUND__) return
	window.__ADD_SINGLE_BOUND__ = true

	EL.addBtn?.addEventListener('click', () => addSingle('dev'))
	EL.addProdBtn?.addEventListener('click', () => addSingle('prod'))
})()

function init() {
	setStatus('Ready')
	loadCategoriesIfNeeded()
}

document.readyState === 'loading'
	? document.addEventListener('DOMContentLoaded', init)
	: init()