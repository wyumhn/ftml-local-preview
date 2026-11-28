# ftml-local-preview

Wikidot（SCP-JP）の原稿を、投稿前に手元で確かめるための査読用ツールです。

Wikidot 構文の下書きを [wdpr](https://github.com/r74tech/wdpr) で HTML にし、SCP-JP の外枠（ヘッダー・
サイドバーなど）とテーマ CSS（Sigma-9 / Black Highlighter ほか）を当てて表示します。Playwright（Chromium）で
スクリーンショットを撮り、簡単な動作チェックもできます。

> [!IMPORTANT]
> **これは疑似環境です。** wdpr は Wikidot の挙動をまねたパーサーなので、出力が Wikidot と完全には一致しません。
> ここで見つかった問題が実環境でも起こるかどうかは、Wikidot（サンドボックス等）で確認してください。
> 差異の例は[既知の差異](#既知の差異実環境で必ず確認すること)にまとめています。

## できること

- `pages/` に置いた原稿を、SCP-JP の見た目でブラウザに表示（保存すると自動で再読込）
- `[[include]]`、`[[iftags]]`、`[[module CSS]]`、`[[module ListPages]]`（ローカルのページだけ対象）に対応
- `theme:*` / `component:*` を SCP-JP/files から読み込み、同名のローカル版があればそちらを優先
- 幅ごとのスクリーンショット、折り畳みを全部開いた版のスクリーンショット
- はみ出し、タブ・折り畳みの動作、構文エラー、コンソールエラー、読み込み失敗、壊れた画像の検出

## 必要なもの

- Node.js 20 以上
- git
- bun（wdpr のビルドに使用。`npm i -g bun` で入れられます）

Windows では、`bun.exe` が PATH になくても npm グローバルの `bun/bin` を探して実行します。

## セットアップ

```bash
git clone <このリポジトリの URL>
cd ftml-local-preview
npm install
npx playwright install chromium
npm run sync
```

`npm run sync` は上流のリポジトリを `vendor/` に取得して wdpr をビルドし、実サイトから外枠を取得します。
初回は数分かかります。

## 使い方

### 1. 原稿を置く

`pages/` に `.ftml` ファイルを置きます（`.txt` `.wikidot` も使えます）。ファイル名がページ名になります。

| ファイル | URL |
|---|---|
| `pages/scp-xxxx-jp.ftml` | `http://localhost:8787/scp-xxxx-jp` |
| `pages/component/foo.ftml` | `http://localhost:8787/component:foo` |

先頭に front matter を書くと、タイトル・タグ・評価などを設定できます。
タグは `[[iftags]]` と ListPages の判定に使われます。

```
---
title: SCP-XXXX-JP - タイトル
tags: scp jp euclid
rating: 25
author: someone
created_at: 2026-01-01
---
本文……
```

リポジトリには `pages/sample.ftml`（Sigma-9）と `pages/sample-bhl.ftml`（Black Highlighter）を同梱しています。

### 2. ブラウザで見る

```bash
npm run serve
```

`http://localhost:8787/` にページ一覧が出ます。原稿を保存すると、ブラウザが自動で再読込します。

テーマは、本文に `[[include :scp-jp:theme:black-highlighter-theme]]` と書くか、URL に
`?theme=black-highlighter-theme` を付けて切り替えます。`vendor/scp-jp-files/theme/` にある名前ならどれでも指定できます。

### 3. スクリーンショットと動作チェック

```bash
npm run shot -- sample --expand
```

```bash
npm run shot -- sample --theme black-highlighter-theme --widths 1280,768,375
```

| オプション | 内容 |
|---|---|
| `--expand` | 折り畳みを全部開いた版のスクリーンショットも撮る |
| `--theme <name>` | テーマを指定する |
| `--widths <幅,...>` | 撮影する画面幅（px） |

`out/` に幅ごとの PNG と `<name>.report.json` を書き出し、次の結果を要約して表示します。
サーバーが起動していなければ自動で起動します。

- 横方向のはみ出し（`#page-content` からはみ出している要素）
- `[[tabview]]` の全タブが切り替わるか、`[[collapsible]]` が開くか
- wdpr の診断（構文エラー等）、コンソールエラー、JS の例外、読み込み失敗、壊れた画像

### include と ListPages の確認

- `[[include]]` はまず `pages/` を探します。たとえば `pages/theme/foo.ftml` を置くと、
  `[[include :scp-jp:theme:foo]]` で SCP-JP/files の同名ページより優先して読まれます（`component:` なども同じ）。
- `[[iftags]]` は、include された先でも表示中のページのタグで判定します（Wikidot と同じ挙動）。
- ListPages の表示を確かめたいときは、front matter だけのダミーページを `pages/` に置いてください。
- `https://scp-jp.wikidot.com/<fullname>/code/<n>`（相対パスの `/<fullname>/code/<n>` も可）は、
  `pages/` か SCP-JP/files にそのページがあれば、n 番目の `[[code]]` の中身を返します。なければ実サイトから取得します。

## 上流の更新を取り込む

```bash
npm run sync
```

`config.json` の `repos` にあるリポジトリを `vendor/` に shallow clone（2 回目以降は更新）します。

| リポジトリ | ブランチ | 用途 |
|---|---|---|
| [r74tech/wdpr](https://github.com/r74tech/wdpr) | develop | パーサー・レンダラー・ランタイム（更新があれば `bun install && bun run build`） |
| [SCP-JP/files](https://github.com/SCP-JP/files) | main | Sigma-9、`theme:*` / `component:*` の include 元 |
| [SCP-JP/Black-Highlighter](https://github.com/SCP-JP/Black-Highlighter) | gh-pages | ビルド済みの BHL の CSS とフォント |

あわせて、実サイトのページ（`config.json` の `site.shellSourceUrl`）から外枠（ヘッダー、トップバー、
サイドバー、フッター）とサイト共通の `<style>` を取り直し、cloudfront などのキャッシュを破棄します。

| オプション | 内容 |
|---|---|
| `--no-shell` | 外枠を取り直さない（オフライン時など） |
| `--force` | 変更がなくても wdpr を再ビルドする |

`vendor/` は上流のミラーです。手で編集しても次の sync で上書きされます。

## ディレクトリ構成

```
ftml-local-preview/
├── config.json          上流リポジトリ、サイト情報、ポート番号
├── pages/               原稿（sample 以外は git 管理外）
├── scripts/
│   ├── sync.mjs         上流の取得・wdpr のビルド・外枠の取得
│   ├── serve.mjs        プレビューサーバー
│   ├── shot.mjs         スクリーンショットと動作チェック
│   ├── compat.css       プレビュー特有の差異を隠す CSS
│   ├── i18n/ja.json     wdpr の既定文言の日本語訳
│   └── lib/             レンダリング、外部リソースの中継など
├── vendor/              上流のミラー（sync で生成）
├── .cache/              外部リソースのキャッシュ
└── out/                 shot の出力
```

## 仕組み

- `scripts/lib/render.mjs`: wdpr の `processWikitext` → `renderWikitext` でレンダリングします。
  `[[module CSS]]` は有効、`[[html]]` はサンドボックスなし（Wikidot 互換）です。
  - `[[include]]`: `pages/` → `vendor/scp-jp-files/<category>/<name>/source.txt` の順に探します。
  - `[[module ListPages]]`: `pages/` のページを front matter の情報で検索します。
  - `[[module Rate]]`: front matter の `rating` を表示するだけです（投票は保存されません）。
- `scripts/lib/ext.mjs`: CSS 内の URL を `/_ext/<host>/...` に書き換えて中継します。
  `scp-jp.github.io/files` と `scp-jp.github.io/Black-Highlighter` は `vendor/` から返し、
  それ以外（cloudfront 上の Wikidot の基盤 CSS、フォント等）は初回に取得して `.cache/ext/` に保存します。
- `scripts/compat.css`: プレビュー特有の差異だけを隠す CSS です。
- `scripts/i18n/ja.json`: 「目次」「脚注」など、wdpr の既定文言の日本語訳です。

## 既知の差異（実環境で必ず確認すること）

- 出力は wdpr のもので、Wikidot の実際の出力と DOM が一致しない箇所があります。
- `[[embed]]` のインライン `style` は wdpr が削除します（`compat.css` で interwiki 用の iframe だけ隠しています）。
- ListPages は本物のサイト検索ではありません。`pages/` のページだけが対象です。
- サイドバーとトップバーは sync した時点の実サイトのコピーで、Wikidot 本体の JS は動きません。
- 他サイト（`:scp-wiki:` など）や、SCP-JP/files にないページの include は空になります。

## Claude Code で査読する

`CLAUDE.md` に、Claude Code で査読するときの手順（原稿の配置 → `npm run shot` → スクリーンショットとレポートの確認）を
書いてあります。ホバーやクリック順など操作が要る確認は、`.claude/launch.json` の `preview` 設定でサーバーを
起動してブラウザペインで行います。

## ライセンス

### このリポジトリ

このリポジトリのコードとドキュメントは、下の「例外」を除き [MIT License](LICENSE) で公開しています。
対象は `scripts/`、`config.json`、`package.json`、`README.md`、`CLAUDE.md`、`.claude/launch.json` などです。

### 例外（MIT ではないもの）

| 対象 | ライセンス | 理由 |
|---|---|---|
| `pages/sample.ftml`、`pages/sample-bhl.ftml` | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/deed.ja) | SCP 財団の記事の書式に沿った原稿のため、SCP 財団の作品と同じライセンスにしています |

`pages/` に置いた原稿やレンダリング結果（`out/`）は、原稿の作者とそのライセンスに従います。
SCP-JP に投稿する記事は、原則として CC BY-SA 3.0 になります。

### このリポジトリに含めていないもの

次のものは `npm run sync` やサーバーの実行時に各自の環境へ取得するだけで、このリポジトリには含めていません
（`vendor/` と `.cache/` は git 管理外です）。MIT の対象外で、それぞれのライセンスや利用規約に従います。

| 取得元 | 保存先 | ライセンス |
|---|---|---|
| [r74tech/wdpr](https://github.com/r74tech/wdpr) | `vendor/wdpr/` | GNU AGPL v3（ftml〈AGPL v3〉や Wikidot Text_Wiki〈LGPL v2.1〉由来の部分を含む。`vendor/wdpr/LICENSE` と `THIRD-PARTY-LICENSES.md` を参照） |
| [SCP-JP/files](https://github.com/SCP-JP/files) | `vendor/scp-jp-files/` | リポジトリにライセンスファイルなし。SCP-JP サイト上のテーマ・コンポーネントとして、SCP-JP のライセンス規約に従います |
| [SCP-JP/Black-Highlighter](https://github.com/SCP-JP/Black-Highlighter) | `vendor/black-highlighter/` | 同上 |
| SCP-JP の実サイト（外枠・サイト共通 CSS） | `.cache/` | SCP-JP のライセンス規約（原則 CC BY-SA 3.0） |
| Wikidot の基盤 CSS・フォント等（cloudfront ほか） | `.cache/ext/` | 各提供元の規約 |

### 利用・再配布するときの注意

- このツールのコードは wdpr を実行時に読み込むだけで、wdpr のコードを含んでいません。MIT はこのリポジトリのコードにだけ適用されます。
- `vendor/` や `.cache/` を含めて配布する場合や、このツールをサーバーとして**他人に公開する**場合は、wdpr の
  AGPL v3（ソースコードの提供義務など）や、SCP-JP のコンテンツの CC BY-SA 3.0（帰属表示・同一ライセンス）にも従う必要があります。
- 個人の PC でローカルの査読に使う限りは、上の義務は問題になりにくい想定です。

本ツールは SCP-JP 公式のものではありません。
