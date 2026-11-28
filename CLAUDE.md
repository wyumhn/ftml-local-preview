# ftml-local-preview

Wikidot (SCP-JP) 原稿のローカル査読環境。詳細は README.md。

## 査読の手順

1. 査読対象の原稿を `pages/<fullname>.ftml` に置く（必要なら front matter でタイトル・タグを設定）。
   ListPages の確認が要るなら、front matter だけのダミーページも `pages/` に置く。
2. `npm run shot -- <fullname> --expand`（テーマ指定は `--theme <name>`、幅は `--widths 1280,375`）。
3. 出力の要約と `out/<name>.report.json` を確認し、`out/*.png` を Read で見て見た目を確認する。
   操作が必要な確認（ホバー、特定の順でのクリック等）は `.claude/launch.json` の `preview` を
   ブラウザペインで開いて行う。
4. 指摘には「wdpr 上での結果であり、実環境での再現は人間が確認する」ことを明記する。
   wdpr と Wikidot の既知の差異（README の「既知の差異」）に当たるものは、原稿の問題と分けて書く。

## 注意

- `vendor/` は上流ミラー。編集しない（`npm run sync` で上書きされる）。
- wdpr のビルドには bun が要る。Windows で `bun.exe` が PATH にない場合は sync.mjs が npm グローバルの
  `bun/bin` を PATH に足して実行する。
- サーバーを止めるときは 8787 番を listen している `serve.mjs` のプロセスだけを止める（node.exe 全体を止めない）。
