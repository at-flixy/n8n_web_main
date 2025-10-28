// Express + Google Sheets (Service Account) + n8n + Registry tools
const path = require('path')
const fs = require('fs')
const express = require('express')
const cors = require('cors')
const { google } = require('googleapis')

require('dotenv').config({ path: path.join(__dirname, '.env') })

const {
	PORT = 5500,
	CORS_ORIGIN = '',
	API_KEY = '',

	// Registry location
	REGISTRY_SPREADSHEET_ID,
	REGISTRY_SHEET = 'Registry',

	// Service Account
	SERVICE_ACCOUNT_FILE = path.join(__dirname, 'service-account.json'),
	GCP_SA_JSON = '',

	// n8n
	N8N_DEV_WEBHOOK_URL = '',
	N8N_DEV_WEBHOOK_HEADER_NAME = 'X-Webhook-Token',
	N8N_DEV_WEBHOOK_TOKEN = '',
	N8N_PROD_WEBHOOK_URL = '',
	N8N_PROD_WEBHOOK_HEADER_NAME = 'X-Webhook-Token',
	N8N_PROD_WEBHOOK_TOKEN = '',
} = process.env

if (!REGISTRY_SPREADSHEET_ID) {
	console.warn('[WARN] REGISTRY_SPREADSHEET_ID is not set.')
}

const app = express()

/* ---------------- CORS ---------------- */
const corsAllow = (CORS_ORIGIN || '')
	.split(',')
	.map(s => s.trim())
	.filter(Boolean)
app.use(
	cors({
		origin(origin, cb) {
			if (!origin) return cb(null, true)
			if (corsAllow.length === 0 || corsAllow.includes(origin))
				return cb(null, true)
			cb(new Error('CORS not allowed: ' + origin))
		},
		credentials: true,
	})
)

/* ---------------- JSON ---------------- */
app.use(express.json({ limit: '1mb' }))

/* -------- Optional x-api-key --------- */
app.use('/api', (req, res, next) => {
	if (!API_KEY) return next()
	const key = req.get('x-api-key') || req.get('X-Api-Key') || ''
	if (key && key === API_KEY) return next()
	return res
		.status(401)
		.json({ ok: false, error: 'Unauthorized (x-api-key mismatch)' })
})

/* ---------------- Health -------------- */
app.get('/api/health', (req, res) => res.json({ ok: true }))

/* ============== Google Auth (SA) ============== */
let _authCache = null
let _authCacheTime = null
const AUTH_CACHE_TTL = 50 * 60 * 1000 // 50 minutes (tokens expire in ~1 hour)

async function getAuthClient() {
	// Check if cache is still valid
	if (_authCache && _authCacheTime) {
		const age = Date.now() - _authCacheTime
		if (age < AUTH_CACHE_TTL) {
			return _authCache
		}
		console.log('[getAuthClient] Cache expired, refreshing auth client')
		_authCache = null
		_authCacheTime = null
	}

	if (_authCache) return _authCache

	let creds
	if (GCP_SA_JSON) {
		const json = Buffer.from(GCP_SA_JSON, 'base64').toString('utf8')
		creds = JSON.parse(json)
	} else {
		const p = path.isAbsolute(SERVICE_ACCOUNT_FILE)
			? SERVICE_ACCOUNT_FILE
			: path.join(__dirname, SERVICE_ACCOUNT_FILE)
		if (!fs.existsSync(p))
			throw new Error(`Service account file not found: ${p}`)
		creds = JSON.parse(fs.readFileSync(p, 'utf8'))
	}
	const scopes = [
		'https://www.googleapis.com/auth/spreadsheets',
		'https://www.googleapis.com/auth/drive.readonly',
	]
	const jwt = new google.auth.JWT(
		creds.client_email,
		null,
		creds.private_key,
		scopes,
		null
	)

	// Pre-authorize to get token and enable automatic refresh
	try {
		await jwt.authorize()
		console.log('[getAuthClient] JWT authorized successfully')
	} catch (e) {
		console.error('[getAuthClient] Failed to authorize JWT:', e.message)
		throw new Error(`Failed to authorize Google Service Account: ${e.message}`)
	}

	_authCache = jwt
	_authCacheTime = Date.now()
	return jwt
}

// Helper to clear auth cache (useful for error recovery)
function clearAuthCache() {
	console.log('[clearAuthCache] Clearing auth cache')
	_authCache = null
	_authCacheTime = null
}

const sheetsAPI = google.sheets('v4')

/* ================= Utils ================= */
function slugify(...parts) {
	return parts
		.map(s =>
			String(s || '')
				.trim()
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, '_')
		)
		.filter(Boolean)
		.join('_')
		.replace(/^_+|_+$/g, '')
}
function colLetter(n) {
	let s = '',
		num = n
	while (num > 0) {
		const m = (num - 1) % 26
		s = String.fromCharCode(65 + m) + s
		num = Math.floor((num - 1) / 26)
	}
	return s
}
function buildRowByHeader(header, obj) {
	return header.map(h =>
		Object.prototype.hasOwnProperty.call(obj, h) ? obj[h] : ''
	)
}

async function ensureModelsSheetAndHeader({
	spreadsheetId,
	sheetName,
	header,
}) {
	const auth = await getAuthClient()
	// open
	let meta
	try {
		meta = await sheetsAPI.spreadsheets.get({ auth, spreadsheetId })
	} catch (e) {
		throw new Error(
			`Cannot open spreadsheet ${spreadsheetId}. ${e.message || e}`
		)
	}
	// sheet exists?
	const exists = (meta.data.sheets || []).some(
		sh => sh.properties && sh.properties.title === sheetName
	)
	if (!exists) {
		try {
			await sheetsAPI.spreadsheets.batchUpdate({
				auth,
				spreadsheetId,
				requestBody: {
					requests: [{ addSheet: { properties: { title: sheetName } } }],
				},
			})
		} catch (e) {
			// Handle race condition: sheet may have been created by another request
			const errMsg = String(e.message || e).toLowerCase()
			if (!errMsg.includes('already exists') && !errMsg.includes('duplicate')) {
				throw e // Re-throw if not a duplicate error
			}
			console.log(`[ensureModelsSheetAndHeader] Sheet "${sheetName}" already exists (race condition handled)`)
		}
	}
	// header
	let currentHeader = []
	try {
		const r = await sheetsAPI.spreadsheets.values.get({
			auth,
			spreadsheetId,
			range: `${sheetName}!1:1`,
		})
		currentHeader = (r.data.values && r.data.values[0]) || []
	} catch {}
	if (!currentHeader.length) {
		await sheetsAPI.spreadsheets.values.update({
			auth,
			spreadsheetId,
			range: `${sheetName}!A1`,
			valueInputOption: 'RAW',
			requestBody: { values: [header] },
		})
	}
}

async function upsertByKey({
	spreadsheetId,
	sheetName,
	header,
	obj,
	keyField = 'Key',
}) {
	const auth = await getAuthClient()
	// ensure header
	let hdrRes = await sheetsAPI.spreadsheets.values.get({
		auth,
		spreadsheetId,
		range: `${sheetName}!1:1`,
	})
	let hdr = (hdrRes.data.values && hdrRes.data.values[0]) || []
	if (!hdr.length) {
		await sheetsAPI.spreadsheets.values.update({
			auth,
			spreadsheetId,
			range: `${sheetName}!A1`,
			valueInputOption: 'RAW',
			requestBody: { values: [header] },
		})
		hdr = header.slice()
	}
	const keyIdx = hdr.indexOf(keyField)
	if (keyIdx === -1) throw new Error(`Header has no "${keyField}" column`)

	const lastCol = colLetter(hdr.length)
	const valuesRes = await sheetsAPI.spreadsheets.values.get({
		auth,
		spreadsheetId,
		range: `${sheetName}!A2:${lastCol}`,
	})
	const rows = valuesRes.data.values || []

	const keyValue = String(obj[keyField] ?? '').trim()
	let foundRowNumber = null
	for (let i = 0; i < rows.length; i++) {
		const cell = (rows[i] || [])[keyIdx] || ''
		if (String(cell).trim() === keyValue && keyValue) {
			foundRowNumber = i + 2
			break
		}
	}
	const rowValues = buildRowByHeader(hdr, obj)

	if (foundRowNumber) {
		await sheetsAPI.spreadsheets.values.update({
			auth,
			spreadsheetId,
			range: `${sheetName}!A${foundRowNumber}:${lastCol}${foundRowNumber}`,
			valueInputOption: 'USER_ENTERED',
			requestBody: { values: [rowValues] },
		})
		return { upsert: 'update', row: foundRowNumber }
	} else {
		await sheetsAPI.spreadsheets.values.append({
			auth,
			spreadsheetId,
			range: `${sheetName}!A1`,
			valueInputOption: 'USER_ENTERED',
			insertDataOption: 'INSERT_ROWS',
			requestBody: { values: [rowValues] },
		})
		return { upsert: 'insert' }
	}
}

/* ---------- n8n helpers ---------- */
function getN8NConfig(env = 'dev') {
	if (env === 'prod') {
		return {
			url: process.env.N8N_PROD_WEBHOOK_URL,
			headerName: process.env.N8N_PROD_WEBHOOK_HEADER_NAME || 'X-Webhook-Token',
			token: process.env.N8N_PROD_WEBHOOK_TOKEN,
		}
	}
	return {
		url: process.env.N8N_DEV_WEBHOOK_URL,
		headerName: process.env.N8N_DEV_WEBHOOK_HEADER_NAME || 'X-Webhook-Token',
		token: process.env.N8N_DEV_WEBHOOK_TOKEN,
	}
}
async function triggerN8N(env, target) {
	const { url, headerName, token } = getN8NConfig(env)
	if (!url) {
		console.log(`[triggerN8N] Skipped (no URL configured for env: ${env})`)
		return { skipped: true, reason: 'no_url' }
	}

	try {
		const headers = { 'Content-Type': 'application/json' }
		if (headerName && token) headers[headerName] = token
		const body = {
			spreadsheet_id: target.spreadsheetId,
			sheet_name: target.sheetName,
		}

		console.log(`[triggerN8N] Triggering ${env} webhook for ${target.sheetName}`)

		const res = await fetch(url, {
			method: 'POST',
			headers,
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(8000),
		})

		const text = await res.text().catch(err => {
			console.warn('[triggerN8N] Failed to read response body:', err.message)
			return ''
		})

		if (!res.ok) {
			console.error(`[triggerN8N] Webhook returned error status ${res.status}:`, text.slice(0, 300))
		}

		return { ok: res.ok, status: res.status, body: text.slice(0, 300) }
	} catch (err) {
		const errorMsg = String(err.message || err)
		console.error(`[triggerN8N] Failed to trigger ${env} webhook:`, errorMsg)

		// Return error object instead of throwing
		return {
			ok: false,
			error: errorMsg,
			isTimeout: errorMsg.toLowerCase().includes('timeout'),
			isNetworkError: errorMsg.toLowerCase().includes('network') || errorMsg.toLowerCase().includes('fetch'),
		}
	}
}

/* ============== Registry ============== */
async function readRegistry() {
	const spreadsheetId = process.env.REGISTRY_SPREADSHEET_ID
	const sheetName = process.env.REGISTRY_SHEET || 'Registry'
	if (!spreadsheetId) throw new Error('REGISTRY_SPREADSHEET_ID is not set')

	const auth = await getAuthClient()
	const res = await sheetsAPI.spreadsheets.values.get({
		auth,
		spreadsheetId,
		range: `${sheetName}!A1:Z`,
	})
	const values = res.data.values || []
	if (values.length === 0) return []

	const headers = (values[0] || []).map(h => String(h || '').trim())
	const hmap = {}
	headers.forEach((h, idx) => {
		hmap[h.toLowerCase()] = idx
	})

	const idx = (name, ...aliases) => {
		const key = String(name).toLowerCase()
		if (key in hmap) return hmap[key]
		for (const a of aliases) {
			const k = String(a).toLowerCase()
			if (k in hmap) return hmap[k]
		}
		return -1
	}

	const rows = values
		.slice(1)
		.map(r => {
			const get = (name, def = '', ...aliases) => {
				const i = idx(name, ...aliases)
				return i >= 0 ? r[i] ?? def : def
			}
			return {
				key: get('key'),
				category: get('category'),
				system_prompt: get('system_prompt'),
				user_prompt: get('user_prompt'),
				search_queries: get('search_queries'),
				json_schema: get('json_schema'),
				confidence_threshold: get('confidence_threshold'),

				target_spreadsheet_id_models: get('target_spreadsheet_id_models', ''),
				target_spreadsheet_id_category: get(
					'target_spreadsheet_id_category',
					''
				),
				target_spreadsheet_id_review: get('target_spreadsheet_id_review', ''),

				models_sheet: get('models_sheet', 'Models'),
				category_sheet: get('category_sheet', 'Category'),
				review_sheet: get('review_sheet', 'Review'),
			}
		})
		.filter(r => r.category || r.key)

	return rows
}

/* ---- helpers needed by registry routes ---- */
function findRegistryRow(items, { category, key }) {
	if (!Array.isArray(items)) return null
	if (category)
		return (
			items.find(
				r => String(r.category || '').trim() === String(category).trim()
			) || null
		)
	if (key)
		return (
			items.find(r => String(r.key || '').trim() === String(key).trim()) || null
		)
	return null
}

function parseSchemaColumns(schema) {
	const base = [
		'Manufacturer',
		'Model',
		'Year',
		'Category',
		'Key',
		'Status',
		'CreatedAt',
		'Sources',
	]
	const required = Array.isArray(schema?.required) ? schema.required : []
	const props = schema && schema.properties ? schema.properties : {}
	const order = Object.keys(props)
	const isBase = new Set(base.map(s => s.toLowerCase()))
	const cols = [...base]

	const toHeader = name =>
		isBase.has(String(name).toLowerCase())
			? base.find(b => b.toLowerCase() === String(name).toLowerCase())
			: name

	// required (без дублей)
	for (const r of required) {
		if (!props[r]) continue
		const h = toHeader(r)
		if (!cols.some(c => c.toLowerCase() === h.toLowerCase())) cols.push(h)
	}
	// остальные по порядку объявления
	for (const k of order) {
		const h = toHeader(k)
		if (!cols.some(c => c.toLowerCase() === h.toLowerCase())) cols.push(h)
	}
	return { columns: cols, base, required, properties: order }
}

async function ensureSheetExists({ spreadsheetId, sheetName }) {
	const auth = await getAuthClient()
	const doc = await sheetsAPI.spreadsheets.get({ auth, spreadsheetId })
	const sheet = (doc.data.sheets || []).find(
		s => s.properties && s.properties.title === sheetName
	)
	if (sheet) return { created: false }

	try {
		await sheetsAPI.spreadsheets.batchUpdate({
			auth,
			spreadsheetId,
			requestBody: {
				requests: [{ addSheet: { properties: { title: sheetName } } }],
			},
		})
		return { created: true }
	} catch (e) {
		// Handle race condition: another request might have created the sheet
		const errMsg = String(e.message || e).toLowerCase()
		if (errMsg.includes('already exists') || errMsg.includes('duplicate')) {
			console.log(`[ensureSheetExists] Sheet "${sheetName}" already exists (race condition handled)`)
			return { created: false }
		}
		throw e
	}
}

async function writeHeader({ spreadsheetId, sheetName, header }) {
	const auth = await getAuthClient()
	await sheetsAPI.spreadsheets.values.update({
		auth,
		spreadsheetId,
		range: `${sheetName}!A1`,
		valueInputOption: 'USER_ENTERED',
		requestBody: { values: [header] },
	})
}
async function readHeader({ spreadsheetId, sheetName }) {
	const auth = await getAuthClient()
	const res = await sheetsAPI.spreadsheets.values.get({
		auth,
		spreadsheetId,
		range: `${sheetName}!1:1`,
	})
	return (res.data.values && res.data.values[0]) || []
}

/* ============== Routes (Registry) ============== */
app.get('/api/registry/categories', async (req, res) => {
	try {
		const rows = await readRegistry()
		const set = new Set()
		rows.forEach(r => {
			if (r.category) set.add(r.category)
		})
		res.json({ ok: true, categories: Array.from(set) })
	} catch (e) {
		res.status(500).json({ ok: false, error: String(e) })
	}
})

app.get('/api/registry/list', async (req, res) => {
	try {
		res.json({ ok: true, items: await readRegistry() })
	} catch (e) {
		res.status(500).json({ ok: false, error: String(e) })
	}
})

app.post('/api/registry/parse-schema', async (req, res) => {
	try {
		const { category, key } = req.body || {}
		const items = await readRegistry()
		const row = findRegistryRow(items, { category, key })
		if (!row) return res.status(404).json({ ok: false, error: 'Not found' })
		let schema = {}
		try {
			schema = JSON.parse(row.json_schema || '{}')
		} catch (err) {
			console.error(`[parse-schema] Failed to parse json_schema for category "${row.category}":`, err.message)
			console.error(`[parse-schema] Invalid JSON:`, row.json_schema?.slice(0, 200))
		}
		const parsed = parseSchemaColumns(schema)
		res.json({
			ok: true,
			schema,
			...parsed,
			target: {
				spreadsheetId: row.target_spreadsheet_id_category,
				sheetName: row.category_sheet || 'Category',
			},
		})
	} catch (e) {
		res.status(500).json({ ok: false, error: String(e) })
	}
})

app.post('/api/registry/provision-category', async (req, res) => {
	try {
		const { category, key } = req.body || {}
		const items = await readRegistry()
		const row = findRegistryRow(items, { category, key })
		if (!row) return res.status(404).json({ ok: false, error: 'Not found' })

		let schema = {}
		try {
			schema = JSON.parse(row.json_schema || '{}')
		} catch (err) {
			console.error(`[provision-category] Failed to parse json_schema for category "${row.category}":`, err.message)
			console.error(`[provision-category] Invalid JSON:`, row.json_schema?.slice(0, 200))
		}
		const { columns } = parseSchemaColumns(schema)

		const target = {
			spreadsheetId: row.target_spreadsheet_id_category,
			sheetName: row.category_sheet || 'Category',
		}
		if (!target.spreadsheetId) {
			return res.status(400).json({
				ok: false,
				error:
					'Missing target_spreadsheet_id_category (empty in Registry row or header name mismatch)',
			})
		}

		await ensureSheetExists(target)
		await writeHeader({ ...target, header: columns })
		res.json({ ok: true, target, columnsCount: columns.length })
	} catch (e) {
		res.status(500).json({ ok: false, error: String(e) })
	}
})

app.post('/api/registry/validate-category', async (req, res) => {
	try {
		const { category, key } = req.body || {}
		const items = await readRegistry()
		const row = findRegistryRow(items, { category, key })
		if (!row) return res.status(404).json({ ok: false, error: 'Not found' })

		let schema = {}
		try {
			schema = JSON.parse(row.json_schema || '{}')
		} catch (err) {
			console.error(`[validate-category] Failed to parse json_schema for category "${row.category}":`, err.message)
			console.error(`[validate-category] Invalid JSON:`, row.json_schema?.slice(0, 200))
		}
		const { columns } = parseSchemaColumns(schema)

		const target = {
			spreadsheetId: row.target_spreadsheet_id_category,
			sheetName: row.category_sheet || 'Category',
		}
		if (!target.spreadsheetId) {
			return res.status(400).json({
				ok: false,
				error:
					'Missing target_spreadsheet_id_category (empty in Registry row or header name mismatch)',
			})
		}

		await ensureSheetExists(target)
		const header = await readHeader(target)
		const valid =
			Array.isArray(header) &&
			header.length === columns.length &&
			header.every((v, i) => String(v).trim() === String(columns[i]).trim())
		res.json({ ok: true, valid, expected: columns, header })
	} catch (e) {
		res.status(500).json({ ok: false, error: String(e) })
	}
})

app.post('/api/registry/test-access', async (req, res) => {
	try {
		const { category, key } = req.body || {}
		const items = await readRegistry()
		const row = findRegistryRow(items, { category, key })
		if (!row) return res.status(404).json({ ok: false, error: 'Not found' })

		const target = {
			spreadsheetId: row.target_spreadsheet_id_category,
			sheetName: row.category_sheet || 'Category',
		}
		if (!target.spreadsheetId)
			return res
				.status(400)
				.json({ ok: false, error: 'Missing target_spreadsheet_id_category' })

		const header = await readHeader(target) // простая попытка чтения
		res.json({ ok: true, canRead: true, header })
	} catch (e) {
		res.status(500).json({ ok: false, error: String(e) })
	}
})

app.post('/api/registry/provision-all', async (req, res) => {
	try {
		const items = await readRegistry()
		const rows = items.filter(r => r.target_spreadsheet_id_category)
		let done = 0,
			errors = []
		for (const r of rows) {
			try {
				let schema = {}
				try {
					schema = JSON.parse(r.json_schema || '{}')
				} catch (err) {
					console.error(`[provision-all] Failed to parse json_schema for category "${r.category}":`, err.message)
					console.error(`[provision-all] Invalid JSON:`, r.json_schema?.slice(0, 200))
				}
				const { columns } = parseSchemaColumns(schema)
				const target = {
					spreadsheetId: r.target_spreadsheet_id_category,
					sheetName: r.category_sheet || 'Category',
				}
				await ensureSheetExists(target)
				await writeHeader({ ...target, header: columns })
				done++
			} catch (e) {
				errors.push({ category: r.category, error: String(e) })
			}
		}
		res.json({ ok: true, total: rows.length, done, errors })
	} catch (e) {
		res.status(500).json({ ok: false, error: String(e) })
	}
})

/* ============== Add Model (dev/prod) — без дублей ============== */

// Helper function to validate model data
function validateModelData(data) {
	const warnings = []
	const errors = []
	const requiredFields = ['Manufacturer', 'Model', 'Year', 'Category']

	for (const field of requiredFields) {
		const value = data[field]
		if (!value || String(value).trim() === '') {
			errors.push(`Missing required field: ${field}`)
		}
	}

	// Warn if target_spreadsheet_id_models is missing (will be checked later)
	if (data.Category && !data.Category.trim()) {
		warnings.push('Category is empty')
	}

	return { valid: errors.length === 0, errors, warnings }
}

app.post('/api/addModel', async (req, res) => {
	try {
		const data = req.body

		// Validate input data
		const validation = validateModelData(data)
		if (!validation.valid) {
			return res.status(400).json({
				ok: false,
				error: 'Validation failed',
				errors: validation.errors,
				warnings: validation.warnings,
			})
		}

		const rows = await readRegistry()
		const rec = rows.find(r => r.category === data.Category)
		if (!rec) {
			return res.status(404).json({
				ok: false,
				error: `Category "${data.Category}" not found in Registry`,
				hint: 'Check Registry sheet for available categories',
			})
		}

		const target = {
			spreadsheetId: rec.target_spreadsheet_id_models,
			sheetName: rec.models_sheet || 'Models',
		}

		// Check if target spreadsheet is configured
		if (!target.spreadsheetId) {
			return res.status(400).json({
				ok: false,
				error: `Category "${data.Category}" has no target_spreadsheet_id_models configured`,
				hint: 'Update Registry sheet with target spreadsheet ID',
			})
		}

		const header = [
			'Manufacturer',
			'Model',
			'Year',
			'Category',
			'Key',
			'Status',
			'CreatedAt',
		]
		await ensureModelsSheetAndHeader({ ...target, header })

		const obj = {
			Manufacturer: String(data.Manufacturer || '').trim(),
			Model: String(data.Model || '').trim(),
			Year: String(data.Year || '').trim(),
			Category: String(data.Category || '').trim(),
			Key:
				(data.Key && String(data.Key).trim()) ||
				slugify(data.Manufacturer, data.Model, data.Year, data.Category),
			Status: data.Status ?? 'Pending',
			CreatedAt: data.CreatedAt ?? new Date().toISOString(),
		}

		const upsert = await upsertByKey({
			...target,
			header,
			obj,
			keyField: 'Key',
		})
		const n8n = await triggerN8N('dev', target).catch(e => ({
			ok: false,
			error: String(e),
		}))
		console.log('[n8n] env=dev ->', getN8NConfig('dev').url || 'none')
		res.json({ ok: true, env: 'dev', target, upsert, n8n })
	} catch (err) {
		const msg = String((err && err.message) || err)
		return res.status(500).json({ ok: false, error: msg })
	}
})

app.post('/api/addModelProd', async (req, res) => {
	try {
		const data = req.body

		// Validate input data
		const validation = validateModelData(data)
		if (!validation.valid) {
			return res.status(400).json({
				ok: false,
				error: 'Validation failed',
				errors: validation.errors,
				warnings: validation.warnings,
			})
		}

		const rows = await readRegistry()
		const rec = rows.find(r => r.category === data.Category)
		if (!rec) {
			return res.status(404).json({
				ok: false,
				error: `Category "${data.Category}" not found in Registry`,
				hint: 'Check Registry sheet for available categories',
			})
		}

		const target = {
			spreadsheetId: rec.target_spreadsheet_id_models,
			sheetName: rec.models_sheet || 'Models',
		}

		// Check if target spreadsheet is configured
		if (!target.spreadsheetId) {
			return res.status(400).json({
				ok: false,
				error: `Category "${data.Category}" has no target_spreadsheet_id_models configured`,
				hint: 'Update Registry sheet with target spreadsheet ID',
			})
		}

		const header = [
			'Manufacturer',
			'Model',
			'Year',
			'Category',
			'Key',
			'Status',
			'CreatedAt',
		]
		await ensureModelsSheetAndHeader({ ...target, header })

		const obj = {
			Manufacturer: String(data.Manufacturer || '').trim(),
			Model: String(data.Model || '').trim(),
			Year: String(data.Year || '').trim(),
			Category: String(data.Category || '').trim(),
			Key:
				(data.Key && String(data.Key).trim()) ||
				slugify(data.Manufacturer, data.Model, data.Year, data.Category),
			Status: data.Status ?? 'Pending',
			CreatedAt: data.CreatedAt ?? new Date().toISOString(),
		}

		const upsert = await upsertByKey({
			...target,
			header,
			obj,
			keyField: 'Key',
		})
		const n8n = await triggerN8N('prod', target).catch(e => ({
			ok: false,
			error: String(e),
		}))
		console.log('[n8n] env=prod ->', getN8NConfig('prod').url || 'none')
		res.json({ ok: true, env: 'prod', target, upsert, n8n })
	} catch (err) {
		return res
			.status(500)
			.json({ ok: false, error: String((err && err.message) || err) })
	}
})

/* ============== Bulk Add Models (dev/prod) ============== */
app.post('/api/bulkAddModels', async (req, res) => {
	try {
		const { items } = req.body
		if (!Array.isArray(items) || items.length === 0) {
			return res.status(400).json({ ok: false, error: 'items must be a non-empty array' })
		}

		const rows = await readRegistry()
		const header = [
			'Manufacturer',
			'Model',
			'Year',
			'Category',
			'Key',
			'Status',
			'CreatedAt',
		]

		// Group items by category
		const byCategory = {}
		for (const item of items) {
			const cat = item.Category || ''
			if (!byCategory[cat]) byCategory[cat] = []
			byCategory[cat].push(item)
		}

		const results = []
		let totalProcessed = 0
		let totalErrors = 0

		for (const [category, categoryItems] of Object.entries(byCategory)) {
			const rec = rows.find(r => r.category === category)
			if (!rec) {
				results.push({ category, error: 'Category not found in Registry', count: categoryItems.length })
				totalErrors += categoryItems.length
				continue
			}

			const target = {
				spreadsheetId: rec.target_spreadsheet_id_models,
				sheetName: rec.models_sheet || 'Models',
			}

			if (!target.spreadsheetId) {
				results.push({ category, error: 'Missing target_spreadsheet_id_models', count: categoryItems.length })
				totalErrors += categoryItems.length
				continue
			}

			try {
				await ensureModelsSheetAndHeader({ ...target, header })

				for (const item of categoryItems) {
					try {
						// Validate each item
						const validation = validateModelData(item)
						if (!validation.valid) {
							console.warn(`[bulkAddModels] Skipping invalid item:`, validation.errors)
							totalErrors++
							continue
						}

						const obj = {
							Manufacturer: String(item.Manufacturer || '').trim(),
							Model: String(item.Model || '').trim(),
							Year: String(item.Year || '').trim(),
							Category: String(item.Category || '').trim(),
							Key: item.Key || slugify(item.Manufacturer, item.Model, item.Year, item.Category),
							Status: item.Status ?? 'Pending',
							CreatedAt: item.CreatedAt ?? new Date().toISOString(),
						}

						await upsertByKey({ ...target, header, obj, keyField: 'Key' })
						totalProcessed++
					} catch (itemErr) {
						console.error(`[bulkAddModels] Error processing item:`, itemErr)
						totalErrors++
					}
				}

				// Trigger n8n webhook for this category
				const n8n = await triggerN8N('dev', target).catch(e => ({
					ok: false,
					error: String(e),
				}))

				results.push({
					category,
					target,
					count: categoryItems.length,
					n8n,
				})
			} catch (catErr) {
				results.push({
					category,
					error: String(catErr),
					count: categoryItems.length,
				})
				totalErrors += categoryItems.length
			}
		}

		res.json({
			ok: true,
			env: 'dev',
			total: items.length,
			processed: totalProcessed,
			errors: totalErrors,
			perTarget: results,
		})
	} catch (err) {
		console.error('[bulkAddModels] Fatal error:', err)
		return res.status(500).json({ ok: false, error: String(err.message || err) })
	}
})

app.post('/api/bulkAddModelsProd', async (req, res) => {
	try {
		const { items } = req.body
		if (!Array.isArray(items) || items.length === 0) {
			return res.status(400).json({ ok: false, error: 'items must be a non-empty array' })
		}

		const rows = await readRegistry()
		const header = [
			'Manufacturer',
			'Model',
			'Year',
			'Category',
			'Key',
			'Status',
			'CreatedAt',
		]

		// Group items by category
		const byCategory = {}
		for (const item of items) {
			const cat = item.Category || ''
			if (!byCategory[cat]) byCategory[cat] = []
			byCategory[cat].push(item)
		}

		const results = []
		let totalProcessed = 0
		let totalErrors = 0

		for (const [category, categoryItems] of Object.entries(byCategory)) {
			const rec = rows.find(r => r.category === category)
			if (!rec) {
				results.push({ category, error: 'Category not found in Registry', count: categoryItems.length })
				totalErrors += categoryItems.length
				continue
			}

			const target = {
				spreadsheetId: rec.target_spreadsheet_id_models,
				sheetName: rec.models_sheet || 'Models',
			}

			if (!target.spreadsheetId) {
				results.push({ category, error: 'Missing target_spreadsheet_id_models', count: categoryItems.length })
				totalErrors += categoryItems.length
				continue
			}

			try {
				await ensureModelsSheetAndHeader({ ...target, header })

				for (const item of categoryItems) {
					try {
						// Validate each item
						const validation = validateModelData(item)
						if (!validation.valid) {
							console.warn(`[bulkAddModelsProd] Skipping invalid item:`, validation.errors)
							totalErrors++
							continue
						}

						const obj = {
							Manufacturer: String(item.Manufacturer || '').trim(),
							Model: String(item.Model || '').trim(),
							Year: String(item.Year || '').trim(),
							Category: String(item.Category || '').trim(),
							Key: item.Key || slugify(item.Manufacturer, item.Model, item.Year, item.Category),
							Status: item.Status ?? 'Pending',
							CreatedAt: item.CreatedAt ?? new Date().toISOString(),
						}

						await upsertByKey({ ...target, header, obj, keyField: 'Key' })
						totalProcessed++
					} catch (itemErr) {
						console.error(`[bulkAddModelsProd] Error processing item:`, itemErr)
						totalErrors++
					}
				}

				// Trigger n8n webhook for this category
				const n8n = await triggerN8N('prod', target).catch(e => ({
					ok: false,
					error: String(e),
				}))

				results.push({
					category,
					target,
					count: categoryItems.length,
					n8n,
				})
			} catch (catErr) {
				results.push({
					category,
					error: String(catErr),
					count: categoryItems.length,
				})
				totalErrors += categoryItems.length
			}
		}

		res.json({
			ok: true,
			env: 'prod',
			total: items.length,
			processed: totalProcessed,
			errors: totalErrors,
			perTarget: results,
		})
	} catch (err) {
		console.error('[bulkAddModelsProd] Fatal error:', err)
		return res.status(500).json({ ok: false, error: String(err.message || err) })
	}
})

app.listen(PORT, () => {
	console.log(`Authless Sheets Proxy on http://localhost:${PORT}`)
})
