'use client';

/** Opens Import from a chatbot from anywhere in the shell, such as the command palette. */
import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';

import { ChatImportDialog } from './chat-import-dialog';

interface ChatImportContextValue {
  /** Open the dialog for one workspace. */
  readonly openChatImport: (organizationId: string) => void;
}

const ChatImportContext = createContext<ChatImportContextValue | null>(null);

/** Props for {@link ChatImportProvider}. */
export interface ChatImportProviderProps {
  readonly children: ReactNode;
}

/** Hosts the single Import from a chatbot dialog for the shell. */
export function ChatImportProvider({ children }: ChatImportProviderProps): JSX.Element {
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const openChatImport = useCallback((id: string) => {
    setOrganizationId(id);
  }, []);
  const value = useMemo(() => ({ openChatImport }), [openChatImport]);
  return (
    <ChatImportContext.Provider value={value}>
      {children}
      <ChatImportDialog
        organizationId={organizationId}
        onOpenChange={(open) => {
          if (!open) setOrganizationId(null);
        }}
      />
    </ChatImportContext.Provider>
  );
}

/** Open Import from a chatbot; a no-op outside the shell. */
export function useChatImport(): ChatImportContextValue {
  return useContext(ChatImportContext) ?? { openChatImport: () => undefined };
}
