# Heredity

骨と関節で生き物を組み立て、その体の動かし方を遺伝的アルゴリズムで進化させる 2D シミュレーターです。
ビルド不要の素の JavaScript（ES Modules）＋ [Planck.js](https://github.com/piqnt/planck.js) で動きます。

設計は [DESIGN.md](DESIGN.md) を参照してください。

## 遊び方

1. **① 作る**：何もないところをクリックして点を置き、点から点へドラッグして骨を作ります。2本の骨が共有する点が関節です。関節をクリックしてモーターと角度制限、骨をクリックしてコア（胴体）を指定します。サンプルから始めることもできます。
2. **② 進化させる**：「開始」で進化が始まります。世代ごとの最高・平均とグラフ、これまでの最優秀のプレビューが表示されます。
3. **③ 観る**：世代ごとの最優秀を再生します。スロー・早送り、2つの世代の重ね合わせ比較ができます。
4. 体を直して、また進化させます。

## ローカルで動かす

ES Modules と Module Worker を使うので、`file://` ではなく HTTP サーバー経由で開いてください。

```sh
python3 -m http.server 8000
# → http://localhost:8000/
```

## テスト

```sh
npm test   # = node --test "tests/*.test.js"
```

検証ルール、GA（選択・交叉・突然変異・再現性）、乱数の再現性、物理の組み立てと評価、保存形式をテストしています。

## GitHub Pages で公開する

リポジトリの **Settings → Pages → Build and deployment** で
**Source: Deploy from a branch**、ブランチと `/ (root)` を選んで保存するだけです（ビルドは不要。`.nojekyll` を置いてあります）。

## ライセンス表記

`vendor/planck.mjs` は Planck.js 1.5.1（MIT License、`vendor/PLANCK_LICENSE`）です。
