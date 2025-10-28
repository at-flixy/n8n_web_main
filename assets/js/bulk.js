/* assets/js/bulk.js - Bulk intake workflow for CSV/XLSX uploads */

const __BASE = window.__REGISTRY_PROXY_BASE__ || ''
const __APIKEY = window.__REGISTRY_PROXY_KEY__ || ''

const $ = sel => document.querySelector(sel)

const EL = {
	ta: $('#bulkTextarea'),
	file: $('#bulkFile'),
	dz: $('#dropzone'),
	parse: $('#parseBtn'),
	clear: $('#clearBtn'),
	copy: $('#copyBtn'),
	msg: $('#bulkMsg'),
	table: $('#bulkTable'),
	tbody: $('#bulkTable tbody'),
	previewBox: $('#bulkPreviewBox'),
	cntTotal: $('#cntTotal'),
	cntReady: $('#cntReady'),
	cntDup: $('#cntDup'),
	cntErr: $('#cntErr'),
	cntMissingCat: $('#cntMissingCat'),
	mapManufacturer: $('#mapManufacturer'),
	mapModel: $('#mapModel'),
	mapYear: $('#mapYear'),
	mapCategory: $('#mapCategory'),
	addTest: $('#addTestBtn'),
	addProd: $('#addProdBtn'),
	debug: $('#debug'),
}

function setMsg(text = '', type = 'info') {
	if (!EL.msg) return
	EL.msg.textContent = text
	EL.msg.dataset.type = type
}

function setDebug(obj) {
	if (!EL.debug) return
	try {
		EL.debug.textContent = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2)
	} catch (err) {
		EL.debug.textContent = String(err)
	}
}

function csvDetectDelimiter(sample) {
	if (sample.includes('\t')) return '\t'
	const comma = (sample.match(/,/g) || []).length
	const sc = (sample.match(/;/g) || []).length
	return comma >= sc ? ',' : ';'
}

function parseCSV(text) {
	const delim = csvDetectDelimiter(text)
	const lines = text.split(/\r?\n/).filter(l => l.trim().length)
	return lines.map(line => line.split(delim).map(c => c.trim()))
}

async function readFileAsText(file) {
	return file.text()
}

function parseXLSX(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader()
		reader.onload = e => {
			try {
				const data = new Uint8Array(e.target.result)
				const wb = XLSX.read(data, { type: 'array' })
				const ws = wb.Sheets[wb.SheetNames[0]]
				const rows = XLSX.utils.sheet_to_json(ws, {
					header: 1,
					raw: false,
					defval: '',
				})
				resolve(rows)
			} catch (err) {
				reject(err)
			}
		}
		reader.onerror = reject
		reader.readAsArrayBuffer(file)
	})
}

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

function autoMap(headers) {
	const normalized = headers.map(h => String(h || '').toLowerCase().trim())
	const find = (...cands) => {
		const idx = normalized.findIndex(x => cands.some(c => x === c || x.includes(c)))
		return idx >= 0 ? idx : -1
	}
	return {
		Manufacturer: find('manufacturer', 'brand', 'make'),
		Model: find('model', 'modelname', 'model_name'),
		Year: find('year', 'yr'),
		Category: find('category', 'cat'),
	}
}

function fillMapping(headers, mapping) {
	const opts = ['(ignore)', ...headers]
	for (const [select, key] of [
		[EL.mapManufacturer, 'Manufacturer'],
		[EL.mapModel, 'Model'],
		[EL.mapYear, 'Year'],
		[EL.mapCategory, 'Category'],
	]) {
		if (!select) continue
		select.innerHTML = opts
			.map((h, idx) => `<option value="${idx === 0 ? -1 : idx - 1}">${opts[idx]}</option>`)
			.join('')
		if (mapping && mapping[key] >= 0) select.value = String(mapping[key])
	}
}

let rawRows = []
let mapped = []
let categoriesSet = new Set()
let missingCats = new Set()
let currentPage = 1
const pageSize = 20

async function fetchCategories() {
	const res = await fetch(`${__BASE}/api/registry/categories`, {
		headers: __APIKEY ? { 'x-api-key': __APIKEY } : {},
	})
	if (!res.ok) throw new Error('Failed to fetch categories')
	const data = await res.json()
	categoriesSet = new Set(data.categories || [])
}

function getMapping() {
	return {
		Manufacturer: parseInt(EL.mapManufacturer?.value ?? -1, 10),
		Model: parseInt(EL.mapModel?.value ?? -1, 10),
		Year: parseInt(EL.mapYear?.value ?? -1, 10),
		Category: parseInt(EL.mapCategory?.value ?? -1, 10),
	}
}

function remap() {
	const mapping = getMapping()
	missingCats = new Set()
	const seen = new Set()
	mapped = []
	currentPage = 1

	for (const row of rawRows.slice(1)) {
		const Manufacturer = mapping.Manufacturer >= 0 ? row[mapping.Manufacturer] : ''
		const Model = mapping.Model >= 0 ? row[mapping.Model] : ''
		const Year = mapping.Year >= 0 ? row[mapping.Year] : ''
		const Category = mapping.Category >= 0 ? row[mapping.Category] : ''

		if (!Manufacturer || !Model) continue

		const Key = slugify(Manufacturer, Model, Year, Category)
		if (seen.has(Key)) continue
		seen.add(Key)

		if (Category && !categoriesSet.has(Category)) missingCats.add(Category)

		mapped.push({
			Manufacturer,
			Model,
			Year,
			Category,
			Key,
			Status: 'Pending',
			CreatedAt: new Date().toISOString(),
		})
	}

	EL.cntTotal.textContent = String(Math.max(rawRows.length - 1, 0))
	EL.cntReady.textContent = String(mapped.length)
	EL.cntDup.textContent = String(Math.max(rawRows.length - 1 - mapped.length, 0))
	EL.cntErr.textContent = '0'
	EL.cntMissingCat.textContent = String(missingCats.size)

	renderPreview()
}

function renderPreview() {
	const total = mapped.length
	const totalPages = Math.max(1, Math.ceil(total / pageSize))
	if (currentPage > totalPages) currentPage = totalPages
	const start = (currentPage - 1) * pageSize
	const end = Math.min(start + pageSize, total)
	const pageRows = mapped.slice(start, end)

	EL.tbody.innerHTML = pageRows
		.map(
			(r, idx) => `
    <tr class="${r.Category && !categoriesSet.has(r.Category) ? 'row-warn' : ''}">
      <td>${start + idx + 1}</td>
      <td>${r.Manufacturer}</td>
      <td>${r.Model}</td>
      <td>${r.Year}</td>
      <td>${r.Category || ''}</td>
      <td>${r.Key}</td>
    </tr>
  `
		)
		.join('')

	const pagerInfo = document.getElementById('pageInfo')
	if (pagerInfo) pagerInfo.textContent = total ? `${currentPage} / ${totalPages}` : '0 / 0'

	const prev = document.getElementById('prevPage')
	const next = document.getElementById('nextPage')
	if (prev) prev.disabled = currentPage <= 1
	if (next) next.disabled = currentPage >= totalPages
}

function copyClean() {
	const lines = mapped.map(r => [r.Manufacturer, r.Model, r.Year, r.Category].join(','))
	const payload = lines.join('\n')
	navigator.clipboard
		.writeText(payload)
		.then(() => setMsg('Copied cleaned data to clipboard.'))
		.catch(() => setMsg('Clipboard copy failed.', 'error'))
}

function clearAll() {
	rawRows = []
	mapped = []
	missingCats = new Set()
	currentPage = 1
	if (EL.ta) EL.ta.value = ''
	if (EL.file) EL.file.value = ''
	EL.tbody.innerHTML = ''
	EL.cntTotal.textContent = '0'
	EL.cntReady.textContent = '0'
	EL.cntDup.textContent = '0'
	EL.cntErr.textContent = '0'
	EL.cntMissingCat.textContent = '0'
	setMsg('')
}

async function handleParse(fileList) {
	setMsg('Parsing input...')
	try {
		await fetchCategories()

		let rows = []
		const textValue = ((EL.ta && EL.ta.value) || '').trim()
		const providedFiles = fileList && fileList.length !== undefined
			? fileList
			: (EL.file && EL.file.files ? EL.file.files : [])

		if (textValue) {
			rows = parseCSV(textValue)
		} else if (providedFiles && providedFiles.length) {
			const file = providedFiles[0]
			const name = (file.name || '').toLowerCase()
			if (name.endsWith('.xlsx')) {
				rows = await parseXLSX(file)
			} else {
				rows = parseCSV(await readFileAsText(file))
			}
		} else {
			setMsg('Paste rows or upload a CSV/XLSX file first.', 'error')
			return
		}

		if (!rows.length) {
			setMsg('No data rows found.', 'error')
			return
		}

		let headers = rows[0].map(x => String(x || '').trim())
		const lc = headers.map(h => h.toLowerCase())
		const looksValid = ['manufacturer', 'model', 'year', 'category'].some(h => lc.includes(h))
		if (!looksValid) {
			const widest = Math.max(...rows.map(r => r.length))
			headers = Array.from({ length: widest }, (_, i) => `Column ${i + 1}`)
			rows = [headers, ...rows]
		}

		rawRows = rows
		const mapping = autoMap(headers)
		fillMapping(headers, mapping)
		remap()
		setMsg(`Parsed ${rows.length - 1} row(s).`)
	} catch (err) {
		setMsg('Failed to parse input.', 'error')
		setDebug(err)
	}
}

async function addBulk(env = 'dev') {
	if (missingCats.size) {
		setMsg(`Missing categories in Registry: ${Array.from(missingCats).join(', ')}`, 'error')
		return
	}
	if (!mapped.length) {
		setMsg('Nothing to send yet. Parse some data first.', 'error')
		return
	}

	const items = mapped.map(r => ({
		Manufacturer: r.Manufacturer,
		Model: r.Model,
		Year: r.Year,
		Category: r.Category,
		Key: r.Key,
		Status: r.Status,
		CreatedAt: r.CreatedAt,
	}))
	const path = env === 'prod' ? '/api/bulkAddModelsProd' : '/api/bulkAddModels'

	setMsg(env === 'prod' ? 'Sending to PROD...' : 'Sending to DEV...')
	try {
		const res = await fetch(`${__BASE}${path}`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				...(__APIKEY ? { 'x-api-key': __APIKEY } : {}),
			},
			body: JSON.stringify({ items }),
		})
		const data = await res.json().catch(() => ({}))
		if (res.ok) {
			setMsg(`Bulk add complete. Total: ${data.total}, targets: ${data.perTarget?.length || 0}.`)
			setDebug(data)
		} else {
			setMsg('Bulk add failed. Check debug output for details.', 'error')
			setDebug(data)
		}
	} catch (err) {
		setMsg('Network or server error during bulk add.', 'error')
		setDebug(err)
	}
}

function bindDragDrop() {
	const zone = EL.dz
	if (!zone) return
	zone.addEventListener('dragover', e => {
		e.preventDefault()
		zone.classList.add('is-over')
	})
	zone.addEventListener('dragleave', () => zone.classList.remove('is-over'))
	zone.addEventListener('drop', e => {
		e.preventDefault()
		zone.classList.remove('is-over')
		const files = e.dataTransfer?.files
		if (files && files.length) {
			handleParse(files)
		}
	})
}

function init() {
	document.getElementById('prevPage')?.addEventListener('click', () => {
		if (currentPage > 1) {
			currentPage -= 1
			renderPreview()
		}
	})
	document.getElementById('nextPage')?.addEventListener('click', () => {
		currentPage += 1
		renderPreview()
	})
	EL.parse?.addEventListener('click', () => handleParse())
	EL.clear?.addEventListener('click', clearAll)
	EL.copy?.addEventListener('click', copyClean)
	EL.addTest?.addEventListener('click', () => addBulk('dev'))
	EL.addProd?.addEventListener('click', () => addBulk('prod'))
	EL.mapManufacturer?.addEventListener('change', remap)
	EL.mapModel?.addEventListener('change', remap)
	EL.mapYear?.addEventListener('change', remap)
	EL.mapCategory?.addEventListener('change', remap)
	bindDragDrop()
}

document.readyState === 'loading'
	? document.addEventListener('DOMContentLoaded', init)
	: init()
