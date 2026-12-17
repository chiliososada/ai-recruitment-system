#!/usr/bin/env bash
# Set or change the mailbox used by the partner-invitation back office (ご案内メール).
#   ssh -t hpe1 "cd ~/recruit/ai-recruitment-system/infra/deploy/recruit && ./set-smtp.sh"
# Asks for the SMTP server and the mailbox password (hidden), rewrites only the mail
# lines of .env (kept at mode 600; the password is never echoed or passed on a command
# line), then recreates only the api container. Run it again to change the password.
set -euo pipefail
cd "$(dirname "$0")"
umask 077

[ -f .env ] || { echo "ERROR: .env がありません(先に deploy.sh の初回手順を実行)" >&2; exit 1; }

current() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
host_default="$(current SMTP_HOST)"
host_default="${host_default:-mail92.onamae.ne.jp}"
port_default="$(current SMTP_PORT)"
port_default="${port_default:-465}"
user_default="$(current SMTP_USER)"
user_default="${user_default:-recruit@toyousoft.co.jp}"

read -rp "送信サーバー [${host_default}]: " host
host="${host:-$host_default}"
read -rp "ポート(465 = SSL / 587 = STARTTLS) [${port_default}]: " port
port="${port:-$port_default}"
read -rp "ユーザー名(メールアドレス) [${user_default}]: " user
user="${user:-$user_default}"
read -rsp "パスワード(入力は表示されません): " pass
echo

[[ "$host" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "ERROR: 送信サーバー名が正しくありません" >&2; exit 1; }
[[ "$port" =~ ^[0-9]{2,5}$ ]] || { echo "ERROR: ポートは数字で入力してください" >&2; exit 1; }
[[ "$user" =~ ^[^[:space:]\'\"]+@[^[:space:]\'\"]+$ ]] || { echo "ERROR: ユーザー名はメールアドレスで入力してください" >&2; exit 1; }
[ -n "$pass" ] || { echo "ERROR: パスワードが空です" >&2; exit 1; }
case "$pass" in
  *"'"*) echo "ERROR: パスワードに ' (シングルクォート) が含まれていると設定できません" >&2; exit 1 ;;
esac

tmp="$(mktemp .env.smtp.XXXXXX)"
trap 'rm -f "$tmp"' EXIT
grep -vE '^(MAIL_PROVIDER|SMTP_HOST|SMTP_PORT|SMTP_SECURE|SMTP_USER|SMTP_PASS)=' .env >"$tmp" || true
{
  echo "MAIL_PROVIDER=smtp"
  echo "SMTP_HOST=$host"
  echo "SMTP_PORT=$port"
  echo "SMTP_USER=$user"
  # Single quotes: compose takes the value literally (a $ in the password stays a $).
  printf "SMTP_PASS='%s'\n" "$pass"
} >>"$tmp"
unset pass
chmod 600 "$tmp"
mv "$tmp" .env

docker compose -f docker-compose.prod.yml --env-file .env up -d api
echo "OK: 送信設定を保存し、api を再起動しました($host:$port / $user)。"
echo "管理画面の「ご案内メール」→「自分宛てにテスト送信」で届くか確認してください。"
