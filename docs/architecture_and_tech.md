# 系統架構與技術堆疊 (Architecture & Tech Stack)

本文件說明「內部專屬點餐系統」背後的運作架構、使用之技術與核心的第三方服務串接方式。

## 1. 系統架構理念 (Serverless)

這是一套完全 **無後端伺服器 (Serverless)** 的網頁應用程式。我們不依賴傳統的 Node.js/PHP/Python 伺服器與 SQL 資料庫，而是將所有邏輯運算交由使用者的瀏覽器 (Frontend) 處理，並將資料的存儲全面託管於 Google 的服務之上。

**優點**：
- **零營運成本**：不需要租用伺服器或資料庫主機。
- **高可用性與安全性**：核心資料儲存於 Google Sheets 中，安全性由 Google OAuth 2.0 把關。
- **易於維護**：管理者只需開啟 Google Sheets 即可對原始資料進行緊急修正或備份。

---

## 2. 核心技術與庫 (Tech Stack)

### 前端技術 (Frontend)
- **HTML5**：使用基本 HTML 架構，以 `Section` 拆分出多個獨立的「頁面 (Pages)」，透過 JS 進行顯示/隱藏的單頁應用 (SPA) 切換。
- **CSS3 (Vanilla CSS)**：不依賴任何外部框架 (如 Bootstrap/Tailwind)。
  - 運用了 **CSS 變數 (`:root`)** 來統一控管品牌顏色 (主色系、背景色)。
  - 實作了現代化的**玻璃擬態 (Glassmorphism)** 與平滑的轉場動畫效果。
- **JavaScript (Vanilla JS)**：負責所有商業邏輯、畫面渲染 (DOM 操作) 與 API 呼叫。

### 後端與資料庫 (Backend & Database)
- **Google Sheets API (v4)**：系統唯一的資料庫層。所有的讀寫操作皆透過呼叫此 API 完成。
- **Google OAuth 2.0 & Identity Services (GIS)**：負責嚴格的身分認證與憑證取得。系統透過此服務獲取存取權杖 (Access Token)，確保只有被授權的員工/使用者才能對資料表進行操作。

---

## 3. 系統核心檔案結構

整個專案由最簡潔的三個核心檔案構成，不需進行編譯 (Build)：

*   **`index.html`**：應用程式的骨架，包含了登入畫面、首頁、點餐介面、開團介面以及管理者後台的原始 DOM 結構。\n*   **`style.css`**：包含所有的視覺排版設計、RWD 響應式佈局以及彈出視窗 (Modal) 和動畫的樣式代碼。
*   **`app.js`**：系統的靈魂。包含：
    1.  **Google API 載入邏輯**：確保系統與 Google 驗證服務對接。
    2.  **角色驗證與路由**：根據登入信箱分配角色，並實作 `pageSwitch()` 功能跳轉頁面。
    3.  **點餐與開團業務邏輯**：資料表讀寫、總金額計算與狀態同步。
*   **`config.js`** (若分離)：供存放 `CLIENT_ID` (OAuth 客戶端 ID) 與 `SPREADSHEET_ID` (資料表 ID) 的設定檔，便於未來抽換環境。
