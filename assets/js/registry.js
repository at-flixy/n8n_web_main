/* assets/js/registry.js - Registry UI & provisioning (Card-based design) */

const __R_BASE = window.__REGISTRY_PROXY_BASE__ || ''
const __R_APIKEY = window.__REGISTRY_PROXY_KEY__ || ''

const $ = selector => document.querySelector(selector)
const $$ = selector => Array.from(document.querySelectorAll(selector))

const UI = {
	log: $('#regLog'),
	search: $('#regSearch'),
	btnProvCat: $('#btnProvision'),
	btnValidate: $('#btnValidate'),
	btnProvAll: $('#btnProvisionAll'),
	btnToggleAll: $('#btnToggleAll'),
	toggleAllText: $('#toggleAllText'),
	grid: $('#registryGrid'),
	pagerInfo: $('#regPageInfo'),
	prev: $('#regPrev'),
	next: $('#regNext'),
}

let REG = []
let FILTERED = []
let SELECTED_CATEGORY = null
let page = 1
const pageSize = 20
let allCollapsed = true

function log(message, type = 'info') {
	if (!UI.log) return
	const line = document.createElement('div')
	line.className = `log-${type}`
	line.textContent = typeof message === 'string' ? message : JSON.stringify(message)
	UI.log.prepend(line)
}

async function apiGET(path) {
	const headers = __R_APIKEY ? { 'x-api-key': __R_APIKEY } : {}
	const res = await fetch(`${__R_BASE}${path}`, { headers })
	const body = await res.json().catch(() => ({}))
	if (!res.ok) throw new Error(body?.error || res.statusText || 'Request failed')
	return body
}

async function api(path, payload) {
	const init = {
		method: payload ? 'POST' : 'GET',
		headers: { 'Content-Type': 'application/json' },
	}
	if (payload) init.body = JSON.stringify(payload)
	if (__R_APIKEY) init.headers['x-api-key'] = __R_APIKEY
	const res = await fetch(`${__R_BASE}${path}`, init)
	const body = await res.json().catch(() => ({}))
	if (!res.ok) throw new Error(body?.error || res.statusText || 'Request failed')
	return body
}

function copyToClipboard(text) {
	if (navigator.clipboard && navigator.clipboard.writeText) {
		navigator.clipboard.writeText(text).then(
			() => log(`Copied: ${text}`, 'ok'),
			() => log('Failed to copy', 'error')
		)
	} else {
		const el = document.createElement('textarea')
		el.value = text
		document.body.appendChild(el)
		el.select()
		document.execCommand('copy')
		document.body.removeChild(el)
		log(`Copied: ${text}`, 'ok')
	}
}

function renderTargetValue(spreadsheetId, sheetName) {
	if (!spreadsheetId) {
		return `<div class="target-value empty">Not configured</div>`
	}
	return `
    <div class="target-value">
      <span class="spreadsheet-id">${spreadsheetId}</span>
      <span class="sheet-name">/ ${sheetName || 'Sheet'}</span>
      <button class="copy-btn" data-copy="${spreadsheetId}" title="Copy Spreadsheet ID">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
          <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"></path>
        </svg>
      </button>
    </div>
  `
}

function renderCard(row) {
	const collapsedClass = allCollapsed ? 'collapsed' : '';
	return `
    <div class="registry-card ${collapsedClass}" data-category="${row.category || ''}">
      <div class="registry-card-header">
        <button class="registry-card-toggle" data-act="toggle" title="Expand/Collapse">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
        <div class="registry-card-title">
          <h3>${row.category || 'Unnamed'}</h3>
          ${row.key ? `<span class="key-badge">${row.key}</span>` : ''}
        </div>
        <div class="registry-card-actions">
          <button class="btn-secondary" data-act="preview" data-category="${row.category}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
              <circle cx="12" cy="12" r="3"></circle>
            </svg>
            Preview
          </button>
          <button class="btn-primary" data-act="apply" data-category="${row.category}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M9 11l3 3L22 4"></path>
              <path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"></path>
            </svg>
            Apply
          </button>
        </div>
      </div>
      <div class="registry-card-body">
        <div class="target-group">
          <div class="target-label">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"></path>
            </svg>
            Category Target
          </div>
          ${renderTargetValue(row.target_spreadsheet_id_category, row.category_sheet)}
        </div>
        <div class="target-group">
          <div class="target-label">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z"></path>
              <polyline points="9 22 9 12 15 12 15 22"></polyline>
            </svg>
            Models Target
          </div>
          ${renderTargetValue(row.target_spreadsheet_id_models, row.models_sheet)}
        </div>
        <div class="target-group">
          <div class="target-label">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"></path>
              <path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"></path>
            </svg>
            Review Target
          </div>
          ${renderTargetValue(row.target_spreadsheet_id_review, row.review_sheet)}
        </div>
      </div>
    </div>
  `
}

function renderGrid() {
	if (!UI.grid) return
	const total = FILTERED.length
	const totalPages = Math.max(1, Math.ceil(total / pageSize))
	page = Math.min(page, totalPages)
	const start = (page - 1) * pageSize
	const rows = FILTERED.slice(start, start + pageSize)

	if (rows.length === 0) {
		UI.grid.innerHTML = `
      <div style="padding: 60px 20px; text-align: center; color: var(--muted); opacity: 0.6;">
        <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="margin: 0 auto 16px; opacity: 0.4;">
          <circle cx="12" cy="12" r="10"></circle>
          <path d="M16 16s-1.5-2-4-2-4 2-4 2M9 9h.01M15 9h.01"></path>
        </svg>
        <p style="font-size: 16px; margin: 0;">No registry entries found</p>
      </div>
    `
	} else {
		UI.grid.innerHTML = rows.map(renderCard).join('')
	}

	if (UI.pagerInfo) UI.pagerInfo.textContent = total ? `Page ${page} of ${totalPages}` : '0 / 0'
	if (UI.prev) UI.prev.disabled = page <= 1
	if (UI.next) UI.next.disabled = page >= totalPages
}

function applyFilter() {
	const query = (UI.search?.value || '').trim().toLowerCase()
	FILTERED = !query
		? REG.slice()
		: REG.filter(row => {
			const category = String(row.category || '').toLowerCase()
			const key = String(row.key || '').toLowerCase()
			return category.includes(query) || key.includes(query)
		})
	page = 1
	renderGrid()
}

async function loadRegistry() {
	try {
		const data = await api('/api/registry/list')
		REG = Array.isArray(data.items) ? data.items : []
		FILTERED = REG.slice()
		page = 1
		renderGrid()
		log(`Loaded ${REG.length} registry entries.`, 'info')

		// Update toggle button text
		if (UI.toggleAllText) {
			UI.toggleAllText.textContent = allCollapsed ? 'Expand All' : 'Collapse All'
		}
	} catch (e) {
		log(String(e), 'error')
		UI.grid.innerHTML = `
      <div style="padding: 60px 20px; text-align: center; color: var(--muted);">
        <p style="font-size: 16px; color: #ff9393;">Failed to load registry</p>
        <p style="font-size: 14px; opacity: 0.7;">${String(e)}</p>
      </div>
    `
	}
}

function updateSchemaPreview(content, empty = false) {
	const box = $('#schemaPreview')
	if (!box) return
	box.innerHTML = content
	box.classList.toggle('is-empty', empty)
}

function getSelectedCategory() {
	const cards = $$('.registry-card')
	for (const card of cards) {
		if (card.classList.contains('selected')) {
			return card.getAttribute('data-category')
		}
	}
	return SELECTED_CATEGORY
}

function bindActions() {
	UI.btnToggleAll?.addEventListener('click', () => {
		allCollapsed = !allCollapsed
		const cards = $$('.registry-card')
		cards.forEach(card => {
			if (allCollapsed) {
				card.classList.add('collapsed')
			} else {
				card.classList.remove('collapsed')
			}
		})
		if (UI.toggleAllText) {
			UI.toggleAllText.textContent = allCollapsed ? 'Expand All' : 'Collapse All'
		}
	})

	UI.btnProvCat?.addEventListener('click', async () => {
		const cat = getSelectedCategory()
		if (!cat) return log('Select a category first (click Preview on a card).', 'warn')
		try {
			const res = await api('/api/registry/provision-category', { category: cat })
			log(res.ok ? `Header applied for ${cat}` : res.error || 'Provision failed', res.ok ? 'ok' : 'error')
		} catch (e) {
			log(String(e), 'error')
		}
	})

	UI.btnValidate?.addEventListener('click', async () => {
		const cat = getSelectedCategory()
		if (!cat) return log('Select a category first (click Preview on a card).', 'warn')
		try {
			const res = await api('/api/registry/validate-category', { category: cat })
			if (res.ok && res.valid) {
				log(`Header is valid for ${cat}`, 'ok')
			} else if (res.ok) {
				log(`Header mismatch for ${cat}. Expected: ${JSON.stringify(res.expected)}`, 'warn')
			} else {
				log(res.error || 'Validate failed', 'error')
			}
		} catch (e) {
			log(String(e), 'error')
		}
	})

	UI.btnProvAll?.addEventListener('click', async () => {
		if (!confirm('Provision all categories? This may take a while.')) return
		try {
			log('Provisioning all categories...', 'info')
			const res = await api('/api/registry/provision-all', {})
			log(res.ok ? `Provisioned: ${res.done}/${res.total}` : res.error || 'Provision all failed', res.ok ? 'ok' : 'error')
			if (res.errors && res.errors.length > 0) {
				res.errors.forEach(err => log(`${err.category}: ${err.error}`, 'error'))
			}
		} catch (e) {
			log(String(e), 'error')
		}
	})

	UI.grid?.addEventListener('click', async event => {
		const copyBtn = event.target.closest('.copy-btn')
		if (copyBtn) {
			const text = copyBtn.getAttribute('data-copy')
			if (text) copyToClipboard(text)
			return
		}

		const btn = event.target.closest('button[data-act]')
		if (!btn) return
		const category = btn.getAttribute('data-category')
		const act = btn.getAttribute('data-act')

		if (act === 'toggle') {
			const card = btn.closest('.registry-card')
			if (card) {
				card.classList.toggle('collapsed')
			}
			return
		}

		if (act === 'preview') {
			SELECTED_CATEGORY = category
			$$('.registry-card').forEach(card => card.classList.remove('selected'))
			const currentCard = btn.closest('.registry-card')
			if (currentCard) currentCard.classList.add('selected')

			try {
				const res = await api('/api/registry/parse-schema', { category })
				updateSchemaPreview(
					`
          <h4>${category}</h4>
          <pre>${
						res.schema && typeof res.schema === 'object'
							? JSON.stringify(res.schema, null, 2)
							: res.schema || 'No schema'
					}</pre>
          <h5>Columns:</h5>
          <ul>${(res.columns || [])
						.map(c => `<li><code>${c}</code></li>`)
						.join('')}</ul>
        `,
					false
				)
				log(`Preview: ${category}`, 'info')
			} catch (e) {
				updateSchemaPreview(`
          <p class="empty-state">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="8" x2="12" y2="12"></line>
              <line x1="12" y1="16" x2="12.01" y2="16"></line>
            </svg>
            Failed to load schema
          </p>
        `, true)
				log(String(e), 'error')
			}
		}

		if (act === 'apply') {
			try {
				const res = await api('/api/registry/provision-category', { category })
				log(res.ok ? `Header applied for ${category}` : res.error || 'Apply failed', res.ok ? 'ok' : 'error')
			} catch (e) {
				log(String(e), 'error')
			}
		}
	})

	UI.prev?.addEventListener('click', () => {
		if (page > 1) {
			page -= 1
			renderGrid()
			window.scrollTo({ top: 0, behavior: 'smooth' })
		}
	})

	UI.next?.addEventListener('click', () => {
		page += 1
		renderGrid()
		window.scrollTo({ top: 0, behavior: 'smooth' })
	})

	UI.search?.addEventListener('input', applyFilter)
}

document.readyState === 'loading'
	? document.addEventListener('DOMContentLoaded', () => {
		bindActions()
		loadRegistry()
	})
	: (bindActions(), loadRegistry())
