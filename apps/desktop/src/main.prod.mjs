import { fileURLToPath } from 'node:url';
// 发布态入口：包名解析编译产物（@buddymux/server 在包内指向 build/js），无 tsx loader。
import { startManagement } from '@buddymux/server';
import { startApp } from './bootstrap.mjs';

const appRoot = fileURLToPath(new URL('./', import.meta.url));

// 端口规划（ADR-011）：prod 12321/12322。
startApp({ startManagement, desktopRoot: appRoot, defaultManagementPort: 12321, defaultGatewayPort: 12322 });
