import { AiChatPage } from '@/components/ai/AiChatPage';

/**
 * 助手对话页路由。
 * 页面本身是客户端组件，会话与配置读取、SSE 和本地持久化都在组件内完成。
 */
export default function AiChatRoute(): React.JSX.Element {
  return <AiChatPage />;
}
