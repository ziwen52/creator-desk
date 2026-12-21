# 第三方软件声明

Creator Desk 随附以下第三方软件，它们各自适用自己的许可证。文件存放在 `vendor/` 目录，版本、来源和 SHA-256 见 [vendor/README.md](vendor/README.md)。
通过 npm 安装的依赖（Electron、React、better-sqlite3、zod 等）的许可证随各自的包分发。

## WPPConnect/WA-JS

- 文件：`vendor/wppconnect-wa.js`（npm 包 `@wppconnect/wa-js` 4.8.6 的 `dist/wppconnect-wa.js`，未修改）
- SHA-256：`7083613c1b5da452b13952ab9a3ca2479a737e447f3348d5e801326f890c42db`
- 项目：https://github.com/wppconnect-team/wa-js
- 版权：Copyright 2021 WPPConnect Team
- 许可证：Apache License 2.0，全文见 `vendor/wppconnect-wa.LICENSE`
- 该文件内打包的其他开源组件的版权与许可声明见 `vendor/wppconnect-wa.js.LICENSE.txt`
- 用途：注入 WhatsApp Web 页面，提供收发消息、读取聊天记录、号码检查等接口。注入前通过 `WPPConfig` 关闭了它默认开启的 Google Analytics 统计上报和第三方链接预览服务器。

## SheetJS Community Edition（xlsx）

- 来源：SheetJS 官方 CDN 的 npm 包 `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`（npm 上的 `xlsx` 停留在 0.18.5，有已知漏洞，不用）
- 版本：0.20.3
- 许可证：Apache License 2.0，全文见 `node_modules/xlsx/LICENSE`
- 用途：「达人」页导入 Excel（.xlsx / .xls），只在本机读取，不联网。

## Mammoth

- 来源：npm 包 `mammoth`
- 版本：1.13.1
- 许可证：BSD-2-Clause，全文见 `node_modules/mammoth/LICENSE`
- 用途：「话术」页导入 .docx，在主进程把文档转成 HTML（图片转成 data URI），不联网。

---

WhatsApp 是 WhatsApp LLC / Meta Platforms, Inc. 的商标。本应用与 WhatsApp、Meta、WPPConnect 均无关联，也未获得其认可。

## libphonenumber-js

- 来源：npm 包 `libphonenumber-js`（1.x），https://gitlab.com/catamphetamine/libphonenumber-js
- 许可证：MIT（全文见 `node_modules/libphonenumber-js/LICENSE`）；其中的号码规则数据来自 Google libphonenumber，Apache License 2.0（见 `node_modules/libphonenumber-js/LICENSE.Apache`）
- 用途：导入和检查号码时判断国际号码是否有效、补默认国家码后有没有歧义。只在本地计算，不联网。
