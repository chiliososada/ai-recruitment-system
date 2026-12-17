# recruit.toyousoft.co.jp デプロイ手順(HPE / 自己ホスト Supabase)

構成: host Kong(443) → 127.0.0.1:56300(web) / 56301(api /api/)。
Supabase(GoTrue+Storage+Postgres/pgvector)・ClamAV は compose 内部で完結する。

## 初回
```bash
cd ~/recruit && git clone git@github.com:chiliososada/ai-recruitment-system.git
cd ai-recruitment-system/infra/deploy/recruit
python3 gen-keys.py > .env          # 完全な .env を生成(秘密鍵+既定値)
./deploy.sh                         # db→supabase→migrate→api/web→smoke
./kong-setup.sh                     # Kong に service/route を追加(冪等)
docker run --rm -v /etc/letsencrypt:/etc/letsencrypt \
  -v /var/certbot/web:/var/certbot/web certbot/certbot certonly \
  --webroot -w /var/certbot/web -n --agree-tos \
  -d recruit.toyousoft.co.jp -d www.recruit.toyousoft.co.jp \
  --cert-name recruit.toyousoft.co.jp
sudo ./kong-cert.sh                 # 証明書を Kong へ登録
```

## 更新時
```bash
git pull --ff-only && ./deploy.sh   # 迁移は追跡表で冪等、無停止再起動
```

## 証明書更新
自動化済み: `/etc/cron.d/certbot-renew-recruit` が毎日 2 回 `certbot-renew.sh` を実行し、
更新時は Kong へ自動反映する(ログ: `/var/log/certbot-renew-recruit.log`)。
手動実行: `sudo ./certbot-renew.sh`

## 取引先へのご案内メール(運営者用の管理画面)
運営者アカウント(role=admin)でログインすると、メニューが「取引先リスト」「ご案内メール」になる。
1. 運営者アカウント: サイトで「企業(採用担当者)」として新規登録 → 下記 SQL で昇格 → 再ログイン。
   ```bash
   ssh hpe1 "docker exec -i recruit-db psql -U postgres -d postgres -v ON_ERROR_STOP=1" <<'SQL'
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where lower(email) = lower('登録したメールアドレス'));
   SQL
   ```
   役割はアカウント自身では変更できない(DB トリガーで拒否)。昇格は上の SQL のみ。
2. 送信設定: `./set-smtp.sh` を実行(送信サーバー・ポート・ユーザー名・パスワードを順に聞かれる。
   パスワードは画面に表示されず .env にだけ保存され、api だけ再起動する。変更時も同じ)。
   ```bash
   ssh -t hpe1 "cd ~/recruit/ai-recruitment-system/infra/deploy/recruit && ./set-smtp.sh"
   ```
   任意で .env に `MAIL_FROM`(既定 `東陽ソフト株式会社 <recruit@toyousoft.co.jp>`)・`MAIL_REPLY_TO`・
   `MAIL_SEND_INTERVAL_SECONDS`(既定 20 秒間隔で 1 通ずつ)を追加できる。
3. 管理画面の「自分宛てにテスト送信」で届くことを確認してから本番送信する。
   未設定のまま本番で送信しようとすると、画面に「設定がまだ」と表示され送信されない。
- 各メールの末尾に送信者情報と配信停止リンクが自動で付く(特定電子メール法)。配信停止した
  アドレスは連絡先を削除しても記録が残り、二度と送られない。
- 宛先不明などで戻ってきたメール(バウンス)は recruit@ の受信箱に届く。送信時点で拒否された
  ものは管理画面に「送信エラー」と表示される。

## 備考
- AI は初期値 mock(決定論・外部呼出なし)。本物に切替える際は .env の
  AI_PROVIDER=anthropic / EMBEDDING_PROVIDER=openai と各 API キーを設定し
  `docker compose -f docker-compose.prod.yml --env-file .env up -d api`。
  ※ 埋め込みprovider切替後はマッチング再計算が必要(初期データ僅少なら影響軽微)。
- メールは GOTRUE_MAILER_AUTOCONFIRM=true(SMTP 未接続)。onamae の SMTP を
  つなぐ場合は auth サービスの GOTRUE_SMTP_* を設定して autoconfirm を外す。
- ポート割当: 56300 web / 56301 api / 56310 db(全て 127.0.0.1 バインド)。
