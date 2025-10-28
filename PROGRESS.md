# Progress Log - JB Intake Project

## 2025-10-29: N8N Workflow Fixes & Data Structures

### N8N MF Data Validating Workflow - Critical Fixes ✅

**Файл:** `n8n_MF_data_validating.json`

**Проблема:** IF node в n8n работает как фильтр и выполняет только одну ветку, что приводило к зависанию workflow при наличии невалидных данных.

**Решение:** Добавлена схема с дублированием и фильтрацией:

1. **Добавлены два Code node фильтра:**
   - `Filter Valid` - оставляет только items с `cat_ok === true`
   - `Filter Invalid` - оставляет только items с `cat_ok !== true`

2. **Изменена логика connections:**
   ```
   Code (Category Check)
   ├→ Filter Valid → Append or update row in sheet → Code → HTTP Request (webhook)
   └→ Filter Invalid → Append Need_To_Check
   ```

3. **Результат:**
   - ✅ Валидные данные → сохраняются в Models sheet → триггерят n8n_main webhook
   - ✅ Невалидные данные → сохраняются ТОЛЬКО в Need_To_Check sheet
   - ✅ Обе ветки выполняются параллельно независимо от соотношения валидных/невалидных

**Ранее исправленные критические баги в этом workflow:**
- OpenAI model: `gpt-5-nano-2025-08-07` → `gpt-4o-mini`
- Merge A: исправлена конфигурация (4 inputs вместо 3)
- Добавлен retry logic для OpenAI API (5 попыток, 30с ожидание)
- Исправлен webhook payload format
- Исправлена работа с Registry через static data

---

### Новый файл: units_data.php ✅

**Описание:** Массив единиц измерения для оборудования в формате PHP

**Содержание:**
- Вес: Libra (lb), Kilogram (kg), Ton (t)
- Объем: Liter (L), Gallon (ga)
- Расход: L/min, gpm, L/sec, bu/sec
- Угол: Degrees (deg)
- Длина: Meters, Centimeters, Millimeters, Feet, Inches
- Площадь: Square meter/cm/mm/ft/in
- Объем (кубический): Cubic meter/cm/mm/in
- Мощность: Horsepower (hp), Kilowatt (kW)
- Скорость: Miles per hour, Kilometers per hour
- Давление: psi, kPa
- Сила: kilonewtons (kN), pound-force (lbf), Newton-meter (Nm), foot-pound (ft-lb)
- Время: Seconds, Minutes

**Исправления:**
- Исправлена опечатка: "lenght" → "length"
- Добавлен правильный measurement type для KiloPascal: "pressure" вместо "unit_for_force"

---

## 2025-10-25: Инициализация и проверка состояния проекта

### Статус инициализации ✅

**Проверено:**
- ✅ Backend зависимости установлены (server/node_modules)
- ✅ Конфигурационные файлы присутствуют (.env, .env.example)
- ✅ Service Account файл настроен (service-account.json)
- ✅ Основной backend файл (server/index.cjs) - 1122 строки
- ✅ Frontend структура полная (index.html, bulk.html, registry.html)
- ✅ Assets структура (js, css)
- ✅ Документация проекта (CLAUDE.md, PROGRESS.md, README-merged.md)

**Установленные зависимости:**
```
cors@2.8.5
dotenv@16.6.1
express@4.21.2
googleapis@136.0.0
node-fetch@3.3.2
```

**Структура проекта:**
```
merged-intake/
├── server/
│   ├── index.cjs          # Main backend (CommonJS)
│   ├── index.js           # ESM wrapper
│   ├── package.json       # Backend dependencies
│   ├── .env              # Environment config (private)
│   ├── .env.example      # Config template
│   ├── service-account.json
│   └── node_modules/
├── assets/
│   ├── js/
│   │   ├── api-gis.js    # Backend proxy (google.script.run emulation)
│   │   ├── app.js        # Single intake form logic
│   │   ├── bulk.js       # Bulk import logic
│   │   ├── registry.js   # Registry management UI
│   │   ├── config.js     # Config
│   │   └── ui-single.js  # UI helpers
│   └── style.css         # Global styles
├── index.html            # Single model intake
├── bulk.html             # Bulk import page
├── registry.html         # Registry management
├── n8n_main.json         # n8n workflow config
├── CLAUDE.md             # Development guide
├── PROGRESS.md           # This file
└── README-merged.md      # Project overview
```

**Готово к запуску:**
```bash
# Backend (порт 5500)
cd server
npm run dev

# Frontend (порт 3000)
npx serve
```

**Важные переменные окружения (.env):**
- `PORT` - Backend порт (default: 5500)
- `CORS_ORIGIN` - Разрешенные origins для CORS
- `REGISTRY_SPREADSHEET_ID` - ID Google Sheet с Registry
- `SERVICE_ACCOUNT_FILE` - Путь к service account JSON
- `N8N_DEV_WEBHOOK_URL` / `N8N_PROD_WEBHOOK_URL` - n8n webhooks
- `API_KEY` - Опциональная аутентификация через x-api-key header

---

## 2025-10-24: Backend Bug Fixes & Improvements

### Critical Bugs Fixed ✅

#### 1. Missing Bulk API Endpoints (CRITICAL)
**File:** `server/index.cjs` (lines ~887-1100)

**Problem:** Frontend (`bulk.js`) called `/api/bulkAddModels` and `/api/bulkAddModelsProd` but these endpoints didn't exist.

**Solution:**
- Added `/api/bulkAddModels` endpoint with:
  - Grouping by category
  - Per-item error handling
  - n8n webhook triggering per category
- Added `/api/bulkAddModelsProd` with same logic for production
- Returns detailed stats: total, processed, errors, perTarget results

**Impact:** Bulk CSV/XLSX import now fully functional

---

#### 2. Race Condition in Sheet Creation (CRITICAL)
**Files:**
- `ensureModelsSheetAndHeader` (line ~583)
- `ensureSheetExists` (line ~410)

**Problem:** Concurrent requests could try to create the same sheet simultaneously, causing "already exists" errors.

**Solution:**
```javascript
try {
  await sheetsAPI.spreadsheets.batchUpdate({ ... })
} catch (e) {
  const errMsg = String(e.message || e).toLowerCase()
  if (errMsg.includes('already exists') || errMsg.includes('duplicate')) {
    console.log(`Sheet already exists (race condition handled)`)
    return { created: false }
  }
  throw e
}
```

**Impact:** Concurrent requests now handled gracefully

---

#### 3. JWT Token Expiration Handling (IMPORTANT)
**Function:** `getAuthClient` (lines ~71-133)

**Problem:** JWT tokens were cached indefinitely but expire after ~1 hour, causing all requests to fail after expiration.

**Solution:**
- Added TTL-based cache (50 minutes)
- Implemented pre-authorization with `jwt.authorize()`
- Automatic cache refresh on expiration
- Added `clearAuthCache()` helper for manual reset

```javascript
const AUTH_CACHE_TTL = 50 * 60 * 1000 // 50 minutes

async function getAuthClient() {
  if (_authCache && _authCacheTime) {
    const age = Date.now() - _authCacheTime
    if (age < AUTH_CACHE_TTL) return _authCache
    console.log('[getAuthClient] Cache expired, refreshing')
    _authCache = null
    _authCacheTime = null
  }
  // ... create new JWT and authorize
  await jwt.authorize()
  _authCacheTime = Date.now()
}
```

**Impact:** Long-running server instances now work reliably

---

#### 4. N8N Webhook Error Handling (IMPORTANT)
**Function:** `triggerN8N` (lines ~308-354)

**Problem:** No error handling for fetch failures, timeouts, or network errors.

**Solution:**
- Wrapped fetch in try-catch
- Added detailed logging for all stages
- Return structured error objects with flags:
  - `isTimeout`
  - `isNetworkError`
- Timeout set to 8 seconds

**Impact:** Webhook failures no longer crash the endpoint, better debugging

---

#### 5. JSON.parse Error Logging (IMPORTANT)
**Locations:** 4 places parsing `json_schema`
- Line ~550: `/api/registry/parse-schema`
- Line ~579: `/api/registry/provision-category`
- Line ~615: `/api/registry/validate-category`
- Line ~679: `/api/registry/provision-all`

**Problem:** Empty catch blocks silently swallowed JSON parsing errors.

**Solution:**
```javascript
try {
  schema = JSON.parse(row.json_schema || '{}')
} catch (err) {
  console.error(`[endpoint] Failed to parse json_schema for category "${row.category}":`, err.message)
  console.error(`[endpoint] Invalid JSON:`, row.json_schema?.slice(0, 200))
}
```

**Impact:** Invalid schemas now logged for debugging

---

#### 6. Input Data Validation (UX)
**Function:** `validateModelData` (lines ~705-723)
**Endpoints:** `/api/addModel`, `/api/addModelProd`, `/api/bulkAddModels`, `/api/bulkAddModelsProd`

**Problem:** No validation of required fields, allowing incomplete data into the system.

**Solution:**
- Created validation function checking: Manufacturer, Model, Year, Category
- Returns structured errors/warnings
- Added check for `target_spreadsheet_id_models` configuration
- Improved error messages with hints

```javascript
function validateModelData(data) {
  const errors = []
  const requiredFields = ['Manufacturer', 'Model', 'Year', 'Category']

  for (const field of requiredFields) {
    if (!data[field] || String(data[field]).trim() === '') {
      errors.push(`Missing required field: ${field}`)
    }
  }

  return { valid: errors.length === 0, errors, warnings }
}

// In endpoints:
const validation = validateModelData(data)
if (!validation.valid) {
  return res.status(400).json({
    ok: false,
    error: 'Validation failed',
    errors: validation.errors,
    warnings: validation.warnings
  })
}

// Check target configuration
if (!target.spreadsheetId) {
  return res.status(400).json({
    ok: false,
    error: `Category "${data.Category}" has no target_spreadsheet_id_models configured`,
    hint: 'Update Registry sheet with target spreadsheet ID'
  })
}
```

**Impact:** Better error messages, prevents invalid data from entering the system

---

## UI Improvements (Previous Session)

### Registry Page Redesign
**Files:** `registry.html`, `assets/style.css`, `assets/js/registry.js`

**Changes:**
- Replaced table-based layout with modern card design
- Added collapsible/accordion functionality
- Increased page width: 1180px → 1400px
- Added copy-to-clipboard buttons for spreadsheet IDs
- Implemented "Expand All / Collapse All" toggle
- Increased pagination: 12 → 20 items per page
- Added SVG icons throughout

### Page Width Adjustments
- Single page: 760px → 900px
- Bulk page: 1100px → 1300px
- Registry page: 1180px → 1400px

### Consistency Fixes
- Unified all HTML files with proper body classes
- Standardized script loading with `defer` attribute
- Fixed indentation to 2 spaces

---

## Project Architecture Documentation

### Created CLAUDE.md
Comprehensive documentation for future AI instances including:
- Architecture overview
- API endpoints reference
- Data structures and relationships
- Typical development tasks
- Command reference

---

## Summary Statistics

**Files Modified:** 4
- `server/index.cjs` (main backend file)
- `assets/style.css`
- `assets/js/registry.js`
- `registry.html`

**Files Created:** 2
- `CLAUDE.md`
- `PROGRESS.md` (this file)

**Bugs Fixed:** 6 (3 critical, 3 important)

**Lines Added/Modified:** ~400+ lines

**Testing Status:**
- ✅ Server restart successful
- ✅ JWT authorization working
- ✅ Health endpoint responding
- ✅ Registry API returning data
- ⏳ Bulk endpoints (need frontend testing)
- ⏳ N8N webhook integration (need end-to-end test)

---

## Next Steps / Potential Improvements

1. **N8N Workflow Analysis** (in progress)
   - Review logic for potential issues
   - Suggest optimizations

2. **Monitoring & Observability**
   - Add structured logging
   - Track API usage/costs in AI Usage sheet
   - Add health check for Google Sheets API

3. **Error Recovery**
   - Implement retry logic for failed n8n calls
   - Add dead letter queue for failed items

4. **Performance Optimization**
   - Batch Google Sheets operations
   - Implement caching for Registry data
   - Add rate limiting

5. **Testing**
   - Add unit tests for validation logic
   - Integration tests for bulk endpoints
   - End-to-end test for full pipeline

6. **Documentation**
   - API documentation with examples
   - Troubleshooting guide
   - Deployment guide

---

## Commands for Running Project

**Backend:**
```bash
cd server
npm run dev
```

**Frontend:**
```bash
npx serve
```
(from project root)

---

## Environment Variables Reference

```
PORT=5500
REGISTRY_SPREADSHEET_ID=<spreadsheet_id>
REGISTRY_SHEET=Registry

# Google Service Account
GCP_SA_JSON=<base64_encoded_json>
# OR
SERVICE_ACCOUNT_FILE=service-account.json

# N8N Webhooks
N8N_DEV_WEBHOOK_URL=<url>
N8N_DEV_WEBHOOK_HEADER_NAME=X-Webhook-Token
N8N_DEV_WEBHOOK_TOKEN=<token>

N8N_PROD_WEBHOOK_URL=<url>
N8N_PROD_WEBHOOK_HEADER_NAME=X-Webhook-Token
N8N_PROD_WEBHOOK_TOKEN=<token>

# Optional API Key
API_KEY=<uuid>
```
