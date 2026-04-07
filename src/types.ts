export interface Config {
  chromeDebugPort: number;
  deepseekUrl: string;
  maxMessagesPerChat: number;
  serverPort: number;
}

export interface ChatRequest {
  message: string;
  stream?: boolean;
}

export interface ChatResponse {
  success: boolean;
  text?: string;
  reasoning_content?: string;
  error?: string;
  messageCount: number;
}
