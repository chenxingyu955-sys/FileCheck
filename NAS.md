# FileCheck 2.0 · NAS

## 部署

在安装了 Docker 和 Compose 的主机上解压 NAS 包，进入含 `compose.yaml` 的目录。容器只提供文件分析、单向备份、每日计划及操作记录，桌面校验和改名仍需 Windows 版。

1. 预先建立三个彼此独立、互不包含的绝对路径，分别存放源数据、备份、配置和记录。请勿通过不同共享名指向相同的实际目录。先用测试数据验证设备兼容性。
2. 将 `.env.example` 复制为 `.env`，修改 FC_SOURCE、FC_TARGET、FC_STATE。将 FC_UID 和 FC_GID 设为能读取源、写入备份及配置目录的普通用户。FC_TZ 默认 Asia/Shanghai。每一组源和目标请使用独立的配置目录，以免沿用别的计划。
3. 将 FC_KEY 设为单独生成的随机访问密钥，至少 24 个字符。可使用密码管理器生成 48 位随机字母数字串。不要共享或提交 .env。
4. 运行以下命令。首次构建需要联网拉取 Node 镜像。

```sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

主机浏览器打开 [本机工作台](http://127.0.0.1:8080)，输入密钥。远程管理可使用 SSH 隧道，将客户端端口映射到 NAS 的 127.0.0.1:8080。不要直接将未加密的管理页面暴露在公网。端口可在 FC_PORT 修改。浏览器关闭标签页后重新访问需要输入密钥。

源目录默认以只读方式挂载，FILECHECK_CLEAN 为 0。工作台仍会按需读取文件内容。目标目录写入默认仅在确认执行后发生；启用每日任务后会按计划自动执行。保持容器运行，查看最近 30 次操作与未处理项。服务不自动清除版本和片段。停止服务前等待备份完成，可用 `docker compose down` 关闭容器，绑定目录保留。

## Deployment

Use Docker Compose on a trusted host. Copy `.env.example` to `.env`. Set three distinct, non-overlapping existing directories for the read-only source, writable backup and writable state. Set the numeric UID and GID of an unprivileged user with the required access. Use a dedicated state folder for each pair. Set FC_TZ and a private random FC_KEY of at least 24 characters.

Run the commands above and open the loopback address on the host or through an SSH tunnel. Enter FC_KEY on the sign-in page. Do not expose plain HTTP publicly. Keep the service running for daily backups. Source cleanup is disabled. Stop with `docker compose down` after tasks complete. Existing data, partial files, versions and settings remain on the host.

The bundled Docker configuration has not been run on a physical NAS. Check the preview, skipped files and available storage with a test dataset first.
