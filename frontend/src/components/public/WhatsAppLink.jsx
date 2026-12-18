import React, { createContext, useContext, useEffect, useState } from 'react';
import { RiWhatsappLine, RiArrowRightUpLine } from 'react-icons/ri';
import api from '../../services/api';

const ChatLink = createContext(null);
const endpoint = api.defaults.baseURL.replace(/\/$/, '') + '/whatsapp';
export const publicChatURL = endpoint + '?start=1';

// One optional, non-blocking lookup for both the hero and footer. Never cache a test number.
export function WhatsAppProvider({ children }) {
  const [link, setLink] = useState(null);
  useEffect(() => {
    let controller;
    const refresh = async () => {
      controller?.abort();
      if (document.hidden) return;
      const request = new AbortController();
      controller = request;
      const deadline = window.setTimeout(() => request.abort(), 3500);
      try {
        const response = await fetch(endpoint, {
          cache: 'no-store', credentials: 'omit', signal: request.signal,
        });
        const number = response.ok && (await response.json())?.data?.number;
        if (controller === request) setLink(typeof number === 'string' && /^[1-9]\d{6,14}$/.test(number)
          ? publicChatURL : null);
      } catch {
        if (controller === request) setLink(null);
      } finally { window.clearTimeout(deadline); }
    };
    refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      controller?.abort();
      controller = null;
    };
  }, []);
  return <ChatLink.Provider value={link}>{children}</ChatLink.Provider>;
}

export default function WhatsAppLink({ hero = false }) {
  const href = useContext(ChatLink);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={'wa-entry' + (hero ? ' wa-entry-hero' : '')}>
      <RiWhatsappLine size={hero ? 24 : 18} aria-hidden="true" />
      <span>WhatsApp Banking{hero && <small>Send “Hi” from your registered number</small>}</span>
      <RiArrowRightUpLine size={18} aria-hidden="true" />
    </a>
  );
}
