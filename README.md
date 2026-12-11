# Heredity

骨と関節で生き物を組み立て、その体の動かし方を遺伝的アルゴリズムで進化させる 2D シミュレーターです。
ビルド不要の素の JavaScript（ES Modules）＋ [Planck.js](https://github.com/piqnt/planck.js) で動きます。

設計は [DESIGN.md](DESIGN.md) を参照してください。

- **2D 版**：`index.html`（公開 URL の直下）
- **3D 版**：`3d/index.html`（公開 URL の `3d/`）。物理は [Rapier](https://rapier.rs/)、描画は [Three.js](https://threejs.org/)

## 遊び方

1. **① 作る**：何もないところをクリックして点を置き、点から点へドラッグして骨を作ります。2本の骨が共有する点が関節です。関節をクリックしてモーターと角度制限、骨をクリックしてコア（胴体）を指定します。サンプルから始めることもできます。
2. **② 進化させる**：「開始」で進化が始まります。世代ごとの最高・平均とグラフ、これまでの最優秀のプレビューが表示されます。右の「目標・筋力・環境」で、何を競わせるか（前進距離・向き自由の移動距離・跳躍の高さ・背伸び・後ろ歩き・回転・ゴール地点で止まる・起き上がり・省エネ歩行・静かに歩く、階段・ハードル・低い天井・溝・坂・でこぼこ道・平均台・段差おりの地形、箱落とし・ボール運び・ボール蹴り上げ・押し相撲・ボールを持ち帰る・シュート・ドミノ倒し・荷物運びの物）、筋力の倍率、環境（通常・低重力・高重力・水中・向かい風・追い風）を選べます。
3. **③ 観る**：世代ごとの最優秀を再生します。スロー・早送り、2つの世代の重ね合わせ比較ができます。
4. 体を直して、また進化させます。

### 3D 版の作り方

- 青い **作業面** の上に点を置きます。作業面は「側面・床・正面」の向きと位置（−／＋ボタン）を切り替えられます
- 点からドラッグすると、その点を通る作業面の上に骨を引きます。点を選ぶと x・y・z を数値で直せます
- 関節では **振る向き**（前後・左右・ひねる）、モーター、角度制限を設定します。モーターなしで下限＝上限にすると固定になります
- 片側（z がプラスの側）を作って **左右対称にする** を押すと、反対側ができます
- 何もないところをドラッグで視点を回転、右ドラッグ／Shift＋ドラッグで移動、ホイール／2本指で拡大縮小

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

- `vendor/planck.mjs`：Planck.js 1.5.1（MIT License、`vendor/PLANCK_LICENSE`）
- `vendor/rapier/rapier.mjs`：Rapier 3D 0.21.0（`@dimforge/rapier3d-compat`、Apache License 2.0、`vendor/rapier/LICENSE`）
- `vendor/three/`：Three.js r187（MIT License、`vendor/three/LICENSE`）
