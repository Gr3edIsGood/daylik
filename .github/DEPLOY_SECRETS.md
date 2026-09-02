# Deploy secrets: настрой в GitHub → Settings → Secrets and variables → Actions

# Адрес сервера (без юзера, порт 22 по умолчанию)
DEPLOY_HOST=45.86.66.48

# Приватный ключ РОВНО как в файле ~/.ssh/daylik_deploy (cat ~/.ssh/daylik_deploy)
# Для Windows: cat ~/.ssh/daylik_deploy > deploy_key_win.txt
#   (убедись, что файл заканчивается на \n — PowerShell может съесть последнюю строку)
DEPLOY_SSH_KEY=-----BEGIN OPENSSH PRIVATE KEY-----
...
-----END OPENSSH PRIVATE KEY-----

# Примечания:
# - Публичный ключ уже добавлен на сервер в ~/.ssh/authorized_keys
#   со строкой: command="/home/yaroslav/bin/daylik-deploy",no-pty,no-agent-forwarding,no-user-rc,no-X11-forwarding
# - Ключ переиспользует ~/.ssh/daylik_deploy.pub (простой, без passphrase)
# - Никогда не коммить .env / приватные ключи в репозиторий (см. .gitignore)