我认真考虑了一下，我认为你的观点是对的，而且我需要纠正上一轮设计工作的一个方向性问题。

**我们应该先定义一套全新的 BuddyMux，而不是先研究旧 BuddyMux 能改成什么样。**

上一轮我过早地把旧项目的架构、文档当成了设计约束。这会产生一个很危险的结果：虽然 UI 换新了，但业务模型、模块边界、数据关系仍然受到旧设计影响，最终可能只是给旧系统装修，而不是真正重构。

我建议调整整个重构策略。

# **一、先明确：技术栈不变，架构可以完全重建**

这是两个不同的层次。

| 层次           | 我的建议           |
| ------------ | -------------- |
| 编程语言         | 优先保留现有选择       |
| 前端框架         | 优先保留现有选择       |
| 桌面运行时        | 优先保留现有选择       |
| 数据库技术        | 可以保留，但重新设计数据模型 |
| 网络通信与基础库     | 经过评估后复用        |
| 业务架构         | **重新设计**       |
| 领域模型         | **重新设计**       |
| 模块边界         | **重新设计**       |
| IPC / API 契约 | **重新设计**       |
| UI / UX      | **全新设计**       |
| 业务代码         | 根据质量决定复用、改造或重写 |

所以，我们不需要因为架构重建，就换掉所有技术栈。

但也不能因为技术栈不变，就认为旧代码一定值得保留。

举个例子：

原来的 Provider 模块，如果 Provider、API Key、模型发现、模型路由全部混在一个组件和几个服务函数里，那么继续修改可能越来越困难。

我们完全可以保留原有 Rust、Vue、SQLite 技术，重新建立 Provider、Credential、Model 等独立领域，再逐步替换旧实现。

**复用技术基础，不继承不合理的业务设计。**

# **二、我建议 BuddyMux 采用全新的目标架构**

我想把 BuddyMux 重新定义为：

> **Local AI Control Plane —— 本地 AI 控制平面。**
>
> 管理 AI 能力来源，构建统一模型目录，配置模型路由，并安全地将能力分发给不同 AI 客户端。

这里最重要的架构决策是：

**把管理控制平面（Control Plane）和模型请求数据平面（Data Plane）分离。**

\#chatgpt-mermaid-\_r_4b0\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_4b0\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_4b0\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_4b0\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_4b0\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b0\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_4b0\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_4b0\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_4b0\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_4b0\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_4b0\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_4b0\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b0\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b0\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_4b0\_ p{margin:0;}#chatgpt-mermaid-\_r_4b0\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b0\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b0\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b0\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_4b0\_ .label text,#chatgpt-mermaid-\_r_4b0\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b0\_ .node rect,#chatgpt-mermaid-\_r_4b0\_ .node circle,#chatgpt-mermaid-\_r_4b0\_ .node ellipse,#chatgpt-mermaid-\_r_4b0\_ .node polygon,#chatgpt-mermaid-\_r_4b0\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_4b0\_ .rough-node .label text,#chatgpt-mermaid-\_r_4b0\_ .node .label text,#chatgpt-mermaid-\_r_4b0\_ .image-shape .label,#chatgpt-mermaid-\_r_4b0\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_4b0\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_4b0\_ .rough-node .label,#chatgpt-mermaid-\_r_4b0\_ .node .label,#chatgpt-mermaid-\_r_4b0\_ .image-shape .label,#chatgpt-mermaid-\_r_4b0\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_4b0\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_4b0\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b0\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b0\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_4b0\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_4b0\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_4b0\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_4b0\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_4b0\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_4b0\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_4b0\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b0\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b0\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_4b0\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b0\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_4b0\_ .icon-shape,#chatgpt-mermaid-\_r_4b0\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_4b0\_ .icon-shape p,#chatgpt-mermaid-\_r_4b0\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_4b0\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_4b0\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_4b0\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_4b0\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_4b0\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_4b0\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_4b0\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_4b0\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_4b0\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b0\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_4b0\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b0\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_4b0\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_4b0\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_4b0\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_4b0\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_4b0\_ .node rect,#chatgpt-mermaid-\_r_4b0\_ .node circle,#chatgpt-mermaid-\_r_4b0\_ .node ellipse,#chatgpt-mermaid-\_r_4b0\_ .node polygon,#chatgpt-mermaid-\_r_4b0\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_4b0\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_4b0\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_4b0\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_4b0\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b0\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Data Plane · 请求数据平面Infrastructure · 基础设施适配层核心领域Control Plane · 管理控制平面Local AI GatewayAuthenticationModel ResolverCredential SelectorProtocol AdapterProvider DriversSecret StoreRepository / SQLiteClient Config AdaptersSources / ProvidersCredentialsModel CatalogRouting PoliciesClient IntegrationsConfiguration SyncDesktop UIApplication ServicesDomain CoreUpstream AI ProvidersWorkBuddy / CodeBuddy /Future Clients

这张图表达的是一个全新的职责分工。

### **1. Control Plane：负责管理**

用户在这里完成：

- 添加 Provider。
- 管理多个 API Key。
- 独立发现和验证模型。
- 建立统一模型目录。
- 管理模型路由策略。
- 管理客户端适配器。
- 预览、同步、恢复客户端配置。
- 查看运行情况与诊断记录。

它不应该直接承担每一次 AI 请求的处理。

### **2. Data Plane：负责运行**

Gateway 负责：

- 接收 WorkBuddy、CodeBuddy 等客户端的请求。
- 验证本地 Gateway Key。
- 解析客户端请求中的模型标识。
- 根据模型路由选择具有该模型访问能力的 Credential。
- 将请求转换为上游 Provider 支持的协议。
- 转发请求。
- 正确处理流式响应和异常。
- 记录必要的运行指标。

这两个平面可以独立演进。

例如，未来 UI 增加新功能，不应该影响正在进行的模型请求；未来支持新的 AI 客户端，也不应该要求重写 Gateway。

# **三、真正需要重新设计的是领域模型**

我认为这里比换 UI 更重要。

BuddyMux 的核心不应该围绕页面组织，而应该围绕业务实体组织。

我建议建立以下领域模型：

\#chatgpt-mermaid-\_r_4b1\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_4b1\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_4b1\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_4b1\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_4b1\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b1\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_4b1\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_4b1\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_4b1\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_4b1\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_4b1\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_4b1\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b1\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b1\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_4b1\_ p{margin:0;}#chatgpt-mermaid-\_r_4b1\_ .entityBox{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_4b1\_ .relationshipLabelBox{fill:rgb(243, 243, 243);opacity:0.7;background-color:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_4b1\_ .relationshipLabelBox rect{opacity:0.5;}#chatgpt-mermaid-\_r_4b1\_ .labelBkg{background-color:rgba(243, 243, 243, 0.5);}#chatgpt-mermaid-\_r_4b1\_ .edgeLabel{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_4b1\_ .edgeLabel .label rect{fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_4b1\_ .edgeLabel .label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b1\_ .edgeLabel .label{fill:rgb(83, 154, 248);font-size:14px;}#chatgpt-mermaid-\_r_4b1\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b1\_ .edge-pattern-dashed{stroke-dasharray:8,8;}#chatgpt-mermaid-\_r_4b1\_ .node rect,#chatgpt-mermaid-\_r_4b1\_ .node circle,#chatgpt-mermaid-\_r_4b1\_ .node ellipse,#chatgpt-mermaid-\_r_4b1\_ .node polygon{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_4b1\_ .relationshipLine{stroke:rgb(143, 143, 143);stroke-width:1px;fill:none;}#chatgpt-mermaid-\_r_4b1\_ .marker{fill:none!important;stroke:rgb(143, 143, 143)!important;stroke-width:1;}#chatgpt-mermaid-\_r_4b1\_ [data-look=neo].labelBkg{background-color:rgba(243, 243, 243, 0.5);}#chatgpt-mermaid-\_r_4b1\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_4b1\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_4b1\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_4b1\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_4b1\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b1\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_4b1\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b1\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}PROVIDERstringidPKstringnamestringbase_urlstringprotocolCREDENTIALstringidPKstringprovider_idFKstringnamestringsecret_refstringstatusPROVIDER_MODELstringidPKstringprovider_idFKstringupstream_model_idstringmodel_idFKCREDENTIAL_MODEL_ACCESSstringcredential_idFKstringprovider_model_idFKstringverification_statusMODELstringidPKstringcanonical_namestringdisplay_nameROUTE_POLICYstringidPKstringmodel_idFKstringstrategyROUTE_CANDIDATEstringidPKstringroute_policy_idFKstringcredential_idFKintpriorityCLIENT_ADAPTERstringidPKstringnamestringconfig_formatCLIENT_INSTALLATIONstringidPKstringadapter_idFKstringeditionCONFIG_TARGETstringidPKstringinstallation_idFKstringconfig_pathSYNC_EXECUTIONstringidPKstringtarget_idFKstringstatusCONFIG_BACKUPstringidPKstringexecution_idFKstringbackup_pathSYNC_RECEIPTstringidPKstringexecution_idFKstringresultcontainsexposesdiscoversaccessible_bymaps_toroutescontainsselected_bydetectsownsreceivescreatesproduces

我特别强调几个设计原则：

**Credential 和 Model 不能简单地做成一对多。**

一个 Provider 有多个 Credential；同一个 Model 也可能被多个 Credential 访问。

这是一种多对多关系，必须保留发现来源和验证状态。

**Model 和 ProviderModel 也不能混为一谈。**

例如两个 Provider 都提供 `gpt-4.1`，它们是不同的上游模型实例，但在 BuddyMux 的统一模型目录中可以归一化为一个逻辑模型。

**Routing 不能直接绑定到 Provider。**

路由应该围绕 Model 选择候选 Credential，这样才能支持多 Key、备用 Key，以及未来更复杂的路由策略。

这些才是 BuddyMux 真正应该建立的业务基础。

# **四、旧代码到底怎么处理？**

这里我不主张全部重写，也不主张尽量复用。

我建议采用一个原则：

**目标架构先行，代码资产后评估。**

具体分成四种处理方式：

| 决策           | 适用情况              |
| ------------ | ----------------- |
| Adopt：直接复用   | 边界清晰、稳定、测试充分的基础能力 |
| Wrap：封装复用    | 功能可用，但内部接口不符合新架构  |
| Rewrite：重新实现 | 业务模型不合理、耦合严重、难以维护 |
| Drop：彻底移除    | 已经没有产品价值或被新能力替代   |

举例：

- Tauri 桌面外壳：如果运行稳定，可以复用。
- Vue 技术栈：可以复用。
- SQLite 驱动：可以复用，但数据库 Schema 重新设计。
- Provider / Credential / Model 领域：按新模型重建。
- Gateway 路由内核：独立评估，不因为它已经存在就必须保留。
- 客户端适配器：保留已经验证的协议知识，但重新整理适配器接口。
- 旧 UI：不要求兼容，直接按照 V3 设计重建。

这里有个关键区别：

**旧代码是否复用，是工程实施阶段的决定，不是产品架构阶段的决定。**

# **五、重构应该怎样推进？**

我建议先设计完整目标系统，再做代码资产盘点。

\#chatgpt-mermaid-\_r_4b2\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_4b2\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_4b2\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_4b2\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_4b2\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b2\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_4b2\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_4b2\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_4b2\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_4b2\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_4b2\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_4b2\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b2\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b2\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_4b2\_ p{margin:0;}#chatgpt-mermaid-\_r_4b2\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b2\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b2\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b2\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_4b2\_ .label text,#chatgpt-mermaid-\_r_4b2\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b2\_ .node rect,#chatgpt-mermaid-\_r_4b2\_ .node circle,#chatgpt-mermaid-\_r_4b2\_ .node ellipse,#chatgpt-mermaid-\_r_4b2\_ .node polygon,#chatgpt-mermaid-\_r_4b2\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_4b2\_ .rough-node .label text,#chatgpt-mermaid-\_r_4b2\_ .node .label text,#chatgpt-mermaid-\_r_4b2\_ .image-shape .label,#chatgpt-mermaid-\_r_4b2\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_4b2\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_4b2\_ .rough-node .label,#chatgpt-mermaid-\_r_4b2\_ .node .label,#chatgpt-mermaid-\_r_4b2\_ .image-shape .label,#chatgpt-mermaid-\_r_4b2\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_4b2\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_4b2\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b2\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b2\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_4b2\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_4b2\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_4b2\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_4b2\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_4b2\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_4b2\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_4b2\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b2\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b2\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_4b2\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_4b2\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_4b2\_ .icon-shape,#chatgpt-mermaid-\_r_4b2\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_4b2\_ .icon-shape p,#chatgpt-mermaid-\_r_4b2\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_4b2\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_4b2\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_4b2\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_4b2\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_4b2\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_4b2\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_4b2\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_4b2\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_4b2\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b2\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_4b2\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_4b2\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_4b2\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_4b2\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_4b2\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_4b2\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_4b2\_ .node rect,#chatgpt-mermaid-\_r_4b2\_ .node circle,#chatgpt-mermaid-\_r_4b2\_ .node ellipse,#chatgpt-mermaid-\_r_4b2\_ .node polygon,#chatgpt-mermaid-\_r_4b2\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_4b2\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_4b2\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_4b2\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_4b2\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_4b2\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}阶段 0：产品与目标架构设计阶段 1：领域模型与接口契约阶段 2：基础工程与模块骨架阶段 3：Provider / Credential/ Model阶段 4：Gateway / Routing阶段 5：Client Integration阶段 6：完整 UI / UX 落地阶段 7：集成测试与旧模块退役旧代码资产盘点复用价值评估

注意：上面的旧代码资产盘点只负责判断哪些东西可以利用，不允许反过来修改阶段 0 的目标架构。

每个阶段都必须有明确的交付物和验收条件。

例如，阶段 3 不是“多 Key 页面完成”，而是：

- 数据库能表达一个 Provider 多个 Credential。
- 每个 Credential 独立执行模型发现。
- 模型和 Credential 关联正确。
- 模型目录正确去重。
- 删除或禁用 Credential 时能保护仍在使用的路由。
- 测试覆盖模型发现失败、重复模型、无鉴权 Provider 等情况。

这才是软件工程意义上的完成。

# **六、我建议我们现在调整已有设计文件**

我认为之前生成的 `buddymux-v3-refactor-design.md` 应该视为过渡版，不再直接作为最终开发依据。

原来的 V3 视觉原型仍然保留，它可以作为视觉方向参考。

但工程设计文档应该重新建立，建议正式形成以下文档体系：

## **BuddyMux · Architecture & Product Blueprint**

全新目标架构 · 与现有代码无关的设计基线

1. **01 · Product Vision & PRD**

   产品定位、用户、核心场景、功能边界、版本规划。
2. **02 · Information Architecture & UX**

   页面结构、用户旅程、导航、交互流程、关键状态。
3. **03 · System Architecture**

   系统上下文图、组件图、模块职责、依赖关系、部署架构。
4. **04 · Domain Model & Database**

   ER 图、实体定义、数据约束、状态机、迁移原则。
5. **05 · API / IPC Contracts**

   命令、事件、请求响应模型、错误语义、版本策略。
6. **06 · Sequence & State Diagrams**

   多 Key 发现、模型路由、Gateway 请求、客户端同步、故障恢复时序。
7. **07 · Security & Reliability**

   Secret 管理、权限边界、备份、原子写入、日志脱敏、故障恢复。
8. **08 · Implementation Roadmap**

   模块实施顺序、测试策略、验收标准、技术债治理。

我的最终判断是：

**不换技术栈，不代表只能局部修补。我们完全可以用原来的技术工具，建设一套全新的 BuddyMux。**

我更愿意把这次工作称为一次“目标架构重建 + 有选择的代码资产复用”，而不是旧系统界面重构。

接下来我建议先把这八份文档设计完整，形成一套真正独立的 V3 蓝图；之后再让本地编码代理对旧代码做资产评估。这样就不会让旧地基决定新楼应该长什么样。