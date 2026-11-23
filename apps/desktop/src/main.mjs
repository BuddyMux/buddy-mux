import { fileURLToPath } from 'node:url';
// 开发态入口：tsx loader 解析 workspace 源码；发布态走 main.prod.mjs（编译产物，无 tsx）。
import { startManagement } from '@buddymux/server';
import { startApp } from './bootstrap.mjs';

const desktopRoot = fileURLToPath(new URL('../', import.meta.url));

// 端口规划（ADR-011）：dev 12331/12332。
startApp({ startManagement, desktopRoot, defaultManagementPort: 12331, defaultGatewayPort: 12332 });
