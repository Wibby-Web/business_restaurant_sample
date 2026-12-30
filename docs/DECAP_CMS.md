# Decap CMS 設定

管理介面頁面在 `src/pages/admin/index.astro`，設定檔在 `public/admin/config.yml`，建置後輸出到 `dist/admin/`。

- 線上管理介面：`https://wibby-web.github.io/business_restaurant_sample/admin/`
- 編輯內容：`src/content/menu/en.json` 與 `src/content/menu/fr.json`
- 上傳圖片：`public/images/menu/`（網站會自動加上部署子路徑）

## 本地編輯（不需要 GitHub 登入）

在兩個終端機分別執行：

```sh
npm run dev
npm run cms
```

`npm run cms` 會啟動 Decap 本地代理（port 8081），它會直接修改專案裡的檔案（不會 commit）。

打開：`http://localhost:4321/business_restaurant_sample/admin/`

編輯完成後用 git commit / push 到 `develop`，GitHub Actions 會重新部署網站。

## 線上編輯（GitHub 登入）

GitHub Pages 是靜態網站，無法保存 OAuth 的 Client Secret，所以線上編輯需要一個小小的 OAuth proxy。
本專案已附一個可部署到 Cloudflare Workers 的版本：`decap-auth/`。

### 1. 部署 OAuth proxy Worker

需要一個 Cloudflare 帳號（Workers Free 即可）。在專案根目錄：

```sh
cd decap-auth
npx wrangler login
npx wrangler deploy
```

部署成功後 Wrangler 會顯示 Worker 的 URL，例如
`https://decap-oauth.<你的-subdomain>.workers.dev`。把它記下來。

`decap-auth/wrangler.toml` 的 `ALLOWED_SITE_IDS` 預設是 `wibby-web.github.io`，只有這個
hostname 的 CMS 能發起登入。若之後綁定自訂網域，記得更新這個值。

### 2. 建立 GitHub OAuth App

到 GitHub → Settings → Developer settings → OAuth Apps → **New OAuth App**
（如果 App 要屬於組織，可在組織的 Settings → Developer settings 建立）。

- **Homepage URL**: `https://wibby-web.github.io/business_restaurant_sample/admin/`
- **Authorization callback URL**: `https://<你的-worker-url>/callback`

建立後記下 **Client ID**，並產生一個 **Client secret**。

### 3. 把 GitHub 憑證存進 Worker

在 `decap-auth/` 目錄下：

```sh
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
```

Client secret 只存在 Worker 的加密 secret 裡，不要寫進 repo 或 `config.yml`。

### 4. 設定 `public/admin/config.yml`

把 `backend.base_url` 的 placeholder 改成你的 Worker URL（結尾不要加 `/`）：

```yaml
backend:
  base_url: https://decap-oauth.<你的-subdomain>.workers.dev
```

commit 並 push 到 `develop`。

### 5. 登入

推上去等 Pages workflow 完成後，開
`https://wibby-web.github.io/business_restaurant_sample/admin/`，按 **Login with GitHub**。

- 只有對 `Wibby-Web/business_restaurant_sample` 有寫入權限的 GitHub 帳號才能儲存內容。
- 儲存時 Decap 會直接 commit 到 `develop`，push 後由現有的 GitHub Actions workflow 部署。

## 選項：Decap Turbo（託管版認證）

不想自己維護 Worker 的話，也可以用官方託管的 Decap Turbo（有免費方案）：註冊、連接 GitHub、
建立 site，然後把 `backend` 改成：

```yaml
backend:
  name: turbo-github
  turbo_site_id: <Turbo site 的 UUID>
  branch: develop
```

這是第三方託管服務；若使用量增加可能需付費。
