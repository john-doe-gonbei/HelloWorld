# Page

入力欄に合言葉を打つと、2ページ目へ進む小さな静的ページです。ビルド不要・依存ライブラリなし。

## 遊び方

1. 1ページ目に表示される暗号文字列を見て、合言葉を入力します。
2. 合言葉は **Hello World** です。表記ゆれは吸収されます。
   - 大文字・小文字: `hello world` / `HELLO WORLD`
   - 空白・記号: `Hello, World!` / `hello_world` / `HelloWorld`
   - 全角入力: `Ｈｅｌｌｏ　Ｗｏｒｌｄ`
3. 正解すると約1秒後に 2ページ目（`#test`）へ遷移します。

## ファイル構成

| ファイル | 内容 |
| --- | --- |
| `index.html` | 1ページ目・2ページ目のマークアップ |
| `style.css` | スタイル |
| `script.js` | タイプライター演出・打鍵音・合言葉判定・2ページ目のBOT |
| `.nojekyll` | GitHub Pages で Jekyll 処理を無効化 |

## ローカルで開く

`index.html` をブラウザで開くだけで動きます。

## GitHub Pages で公開する

1. このフォルダの中身をリポジトリのルートに push します。
2. リポジトリの **Settings → Pages** で、Source を `Deploy from a branch`、Branch を `main` / `(root)` にして保存します。
3. 数分後、`https://<ユーザー名>.github.io/<リポジトリ名>/` で公開されます。

## 設定を変えるには

- 合言葉: `script.js` の `matches()` 内の `'helloworld'`（小文字・記号なし）
- 遷移までの猶予: `script.js` 冒頭の `DELAY_MS`
- 1ページ目の文字列: `index.html` の `data-text`
