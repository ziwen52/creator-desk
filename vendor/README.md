# vendor/

存放无法通过 npm 安装的第三方文件。每个文件需要在此注明：来源 URL、版本、许可证、用途。

## wppconnect-wa.js

| 项 | 内容 |
| --- | --- |
| 来源 | npm 包 `@wppconnect/wa-js` 的 `dist/wppconnect-wa.js`（<https://github.com/wppconnect-team/wa-js>） |
| 版本 | 4.8.6 |
| SHA-256 | `7083613c1b5da452b13952ab9a3ca2479a737e447f3348d5e801326f890c42db` |
| 许可证 | Apache-2.0（全文见 `wppconnect-wa.LICENSE`；打包内附带的第三方许可见 `wppconnect-wa.js.LICENSE.txt`） |
| 用途 | 注入 WhatsApp Web 页面主世界，提供 `window.WPP` 接口 |

- 主进程启动时会校验 SHA-256（常量在 `src/main/whatsapp/config.ts`），不一致就拒绝注入；`tests/main/whatsapp-config.test.ts` 也会检查。
- 升级步骤：`npm pack @wppconnect/wa-js@<版本>`，取出 `package/dist/wppconnect-wa.js` 覆盖到这里，同时更新本表、`config.ts` 里的版本号和哈希。
- `.gitattributes` 对 `vendor/*.js` 设置了 `-text`，防止换行转换改变哈希。

## 关于敏感信息检查

`npm run check:secrets` 只对本文件里以「## 文件名」登记了**版本**和 **SHA-256**、且实际内容哈希与登记一致的文件，跳过「连续 10 位以上数字」这一项（压缩代码里的常量会误报）。密钥格式检查和 5MB 大小检查对 vendor/ 照常生效；新放进来没登记、或内容被改过的文件，数字检查也照常进行。
