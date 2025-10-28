# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Описание проекта

Это fullstack-приложение для управления реестром оборудования (тракторы, комбайны и т.д.) с интеграцией Google Sheets и n8n webhooks. Проект использует:

- **Backend**: Node.js + Express с аутентификацией через Google Service Account
- **Frontend**: Vanilla JavaScript (без фреймворков)
- **Database**: Google Sheets (используется как база данных)
- **Интеграции**: n8n webhooks для автоматизации

## Архитектура

### Backend (`server/`)

Основной файл: `server/index.cjs` (CommonJS)
- `server/index.js` - ESM wrapper, который импортирует `index.cjs`
- Используется Google Sheets API v4 через Service Account (JWT)
- CORS настраивается через переменные окружения
- Опциональная авторизация через `x-api-key` header

**Ключевые концепции:**

1. **Registry Sheet** - центральная таблица с метаданными категорий:
   - Хранит конфигурацию для каждой категории (промпты, схемы, target spreadsheets)
   - Каждая строка описывает категорию со своими настройками
   - Поля: `category`, `key`, `system_prompt`, `user_prompt`, `json_schema`, `target_spreadsheet_id_models`, `target_spreadsheet_id_category`, `models_sheet`, `category_sheet`, `review_sheet`

2. **Models Sheet** - таблица для хранения моделей оборудования:
   - Создается автоматически в target spreadsheet
   - Стандартные колонки: Manufacturer, Model, Year, Category, Key, Status, CreatedAt
   - Используется upsert по полю `Key` (дедупликация)

3. **Category Sheet** - таблица с динамическими колонками:
   - Колонки генерируются из `json_schema` в Registry
   - Базовые колонки + required поля + остальные properties из схемы

4. **Service Account аутентификация**:
   - Использует JWT токен из `service-account.json` или переменной `GCP_SA_JSON` (base64)
   - Права: `spreadsheets`, `drive.readonly`

### Frontend (`assets/`)

**Структура:**
- `index.html` - Single model intake form
- `bulk.html` - Bulk model import
- `registry.html` - Registry management interface
- `assets/js/api-gis.js` - Proxy для вызовов backend (эмулирует `google.script.run` API)
- `assets/js/app.js` - Логика для single intake
- `assets/js/bulk.js` - Логика для bulk import
- `assets/js/registry.js` - Логика для registry управления

**API Proxy паттерн:**
Frontend использует `google.script.run`-подобный интерфейс для вызовов backend:
```javascript
google.script.run
  .withSuccessHandler(callback)
  .withFailureHandler(errorCallback)
  .methodName(payload)
```

Под капотом `api-gis.js` делает fetch на `/api/methodName` с JSON payload.

### Основные API endpoints

**Registry endpoints:**
- `GET /api/registry/categories` - список категорий
- `GET /api/registry/list` - полный список записей Registry
- `POST /api/registry/parse-schema` - парсинг JSON schema для категории
- `POST /api/registry/provision-category` - создание Category sheet с header
- `POST /api/registry/validate-category` - проверка header в Category sheet
- `POST /api/registry/test-access` - проверка доступа к spreadsheet
- `POST /api/registry/provision-all` - provision всех категорий

**Model endpoints:**
- `POST /api/addModel` - добавить модель (dev env + n8n dev webhook)
- `POST /api/addModelProd` - добавить модель (prod env + n8n prod webhook)

## Команды для разработки

### Запуск backend
```bash
cd server
npm install
npm run dev  # запускает server на http://localhost:5500
```

### Запуск frontend
```bash
# из корня проекта
npx serve .  # запускает статический сервер на http://localhost:3000
```

### Конфигурация

Создайте `server/.env`:
```env
PORT=5500
CORS_ORIGIN=http://localhost:3000,http://127.0.0.1:3000
REGISTRY_SPREADSHEET_ID=your_registry_sheet_id
REGISTRY_SHEET=Registry

# Service Account (один из двух способов):
SERVICE_ACCOUNT_FILE=./service-account.json
# или:
# GCP_SA_JSON=base64_encoded_json

# Опционально:
API_KEY=your_api_key
N8N_DEV_WEBHOOK_URL=https://...
N8N_DEV_WEBHOOK_TOKEN=...
N8N_PROD_WEBHOOK_URL=https://...
N8N_PROD_WEBHOOK_TOKEN=...
```

**Важно:** Google Sheet должен быть расшарен с email из service account (Editor права).

## Важные функции и паттерны

### `slugify()` (server/index.cjs:105)
Генерирует уникальный ключ из Manufacturer, Model, Year, Category

### `upsertByKey()` (server/index.cjs:182)
Upsert логика для избежания дубликатов:
- Ищет строку по значению в колонке `keyField` (обычно "Key")
- Если найдена - обновляет, если нет - добавляет новую строку

### `parseSchemaColumns()` (server/index.cjs:365)
Конвертирует JSON Schema в список колонок для Google Sheets:
- Базовые колонки идут первыми
- Затем required поля
- Затем остальные properties в порядке объявления

### `ensureModelsSheetAndHeader()` (server/index.cjs:133)
Создает sheet если не существует и добавляет header

### Frontend паттерн с Proxy (api-gis.js)
Использует ES6 Proxy для перехвата вызовов методов и преобразования их в HTTP requests

## Особенности разработки

1. **Две среды (dev/prod)**: addModel vs addModelProd - разные n8n webhooks
2. **Дедупликация**: все модели upsert'ятся по полю Key
3. **Динамические схемы**: каждая категория может иметь свой набор полей через json_schema
4. **Service Account**: не требует OAuth flow, но нужен share spreadsheet
5. **Frontend variables**: `window.__REGISTRY_PROXY_BASE__` и `window.__REGISTRY_PROXY_KEY__` задаются в HTML

## Структура данных

### Registry Row
```javascript
{
  key: string,
  category: string,
  system_prompt: string,
  user_prompt: string,
  search_queries: string,
  json_schema: string, // JSON string
  confidence_threshold: string,
  target_spreadsheet_id_models: string,
  target_spreadsheet_id_category: string,
  target_spreadsheet_id_review: string,
  models_sheet: string, // default: "Models"
  category_sheet: string, // default: "Category"
  review_sheet: string // default: "Review"
}
```

### Model Object
```javascript
{
  Manufacturer: string,
  Model: string,
  Year: string,
  Category: string,
  Key: string, // auto-generated if empty
  Status: string, // default: "Pending"
  CreatedAt: string // ISO date
}
```

## Типичные задачи

### Добавить новый endpoint
1. Добавить роут в `server/index.cjs`
2. При необходимости обновить `assets/js/api-gis.js` (если нужен специфичный вызов)
3. Использовать существующие функции: `getAuthClient()`, `sheetsAPI`, `readRegistry()`

### Добавить новое поле в Models
1. Обновить `header` массив в `/api/addModel` и `/api/addModelProd`
2. Добавить поле в payload в `assets/js/app.js` или `bulk.js`
3. Обновить функцию `buildRowByHeader()` если требуется специальная логика

### Добавить новую категорию
1. Добавить строку в Registry Sheet
2. Заполнить обязательные поля: category, target_spreadsheet_id_category, json_schema
3. Использовать `/api/registry/provision-category` для создания Category sheet

### Отладка
- Backend логи: `console.log` в `server/index.cjs`
- Frontend: проверить `#debug` элемент или browser console
- Проверить CORS если fetch фейлится
- Проверить permissions для service account на spreadsheet
