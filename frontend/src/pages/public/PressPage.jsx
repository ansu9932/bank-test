import React from 'react';
import { motion } from 'framer-motion';
import { Mail, Phone, Clock } from 'lucide-react';

import PageTransition from '../../components/public/PageTransition';
import { Section, SectionTitle, PageHero } from '../../components/public/sections';
import { staggerContainer, fadeUp, inView } from '../../components/public/ui';

const CONTACTS = [
  { icon: Mail, title: 'Press', value: 'press@alisterbank.com', href: 'mailto:press@alisterbank.com' },
  { icon: Phone, title: 'Media Line', value: '1-800-425-4783 Ext. 2', href: 'tel:18004254783' },
  { icon: Clock, title: 'Hours', value: 'Monday–Friday, 9:00 AM – 6:00 PM ET', href: '#hours' },
];

export default function PressPage() {
  return (
    <PageTransition
      title="Press & Newsroom — Alister Bank"
      description="Project information and media contacts for Alister Bank. Media inquiries: press@alisterbank.com."
    >
      <PageHero eyebrow="Newsroom" title="Alister Bank" highlight="Newsroom" subtitle="Project information and media contacts for Alister Bank." />

      {/* Media contact */}
      <Section className="!pt-0">
        <motion.div variants={fadeUp} initial="hidden" whileInView="show" viewport={inView} className="rounded-3xl al-glass border border-white/[0.08] p-6 sm:p-8">
          <div className="grid sm:grid-cols-3 gap-5">
            <div className="flex items-center gap-3">
              <span className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(204,0,0,0.12)', border: '1px solid rgba(204,0,0,0.3)' }}><Mail size={20} style={{ color: '#FF3333' }} /></span>
              <div><p className="text-xs uppercase tracking-wider" style={{ color: 'rgba(255,255,255,0.5)' }}>Media Inquiries</p><p className="text-white font-medium text-sm">press@alisterbank.com</p></div>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(204,0,0,0.12)', border: '1px solid rgba(204,0,0,0.3)' }}><Phone size={20} style={{ color: '#FF3333' }} /></span>
              <div><p className="text-xs uppercase tracking-wider" style={{ color: 'rgba(255,255,255,0.5)' }}>Press Line</p><p className="text-white font-medium text-sm">1-800-425-4783 Ext. 2</p></div>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(204,0,0,0.12)', border: '1px solid rgba(204,0,0,0.3)' }}><Clock size={20} style={{ color: '#FF3333' }} /></span>
              <div><p className="text-xs uppercase tracking-wider" style={{ color: 'rgba(255,255,255,0.5)' }}>Response Time</p><p className="text-white font-medium text-sm">Within 1 business day</p></div>
            </div>
          </div>
        </motion.div>
      </Section>

      {/* Contact comms team */}
      <Section>
        <SectionTitle eyebrow="Get in Touch" title="Contact the Communications Team" />
        <motion.div variants={staggerContainer(0.1)} initial="hidden" whileInView="show" viewport={inView} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {CONTACTS.map((c) => (
            <motion.a key={c.title} href={c.href} variants={fadeUp} className="rounded-2xl al-glass border border-white/[0.08] p-6 text-center hover:border-[#CC0000] transition-colors block">
              <div className="w-14 h-14 rounded-2xl mx-auto flex items-center justify-center mb-4" style={{ background: 'rgba(204,0,0,0.12)', border: '1px solid rgba(204,0,0,0.3)' }}>
                <c.icon size={24} style={{ color: '#FF3333' }} />
              </div>
              <p className="text-sm" style={{ color: 'rgba(255,255,255,0.55)' }}>{c.title}</p>
              <p className="text-white font-medium mt-1 text-sm break-words">{c.value}</p>
            </motion.a>
          ))}
        </motion.div>
      </Section>
    </PageTransition>
  );
}
