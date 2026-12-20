import React, { useEffect, useRef, useState } from 'react';
import { animate } from 'animejs';
import { ArrowDownToLine, CircleCheck, LoaderCircle, X } from 'lucide-react';
import api from '../services/api';
import './loans.css';

export const money = cents => (Number(cents || 0) / 100).toLocaleString('en-US',{style:'currency',currency:'USD'});
export const day = value => value ? new Date(value).toLocaleDateString('en-GB',{day:'numeric', month:'short',year:'numeric', timeZone:'Asia/Kolkata'}) : '—';
export const moment = value => value ? day(value) + ' · ' + new Date(value).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'}) + ' IST' : '—';
export const labels = { verifying:'Confirm application',submitted:'Under review',approved:'Agreement ready',signing:'Confirm signature',scheduled:'Credit scheduled',active:'Active',closed:'Repaid',declined:'Declined',cancelled:'Cancelled',held:'Credit on hold' };
export const errText = e => e.response?.data?.message || 'Unable to load this information. Please try again.';
export async function get(path) { return (await api.get(path)).data.data; }
export async function post(path,data = {},pass) {
  const config = data instanceof FormData ? { headers:{ 'Content-Type':'multipart/form-data' }, timeout:90000 } : {};
  if (pass) config.headers = { ...config.headers, 'X-Loan-Access':pass };
  return (await api.post(path,data,config)).data.data;
}
export function useData(path, interval) {
  const [result, setResult] = useState({});
  const [n,setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let current = true;
    get(path).then(value => { if (current) setResult({ path,value }); })
      .catch(e => { if (current) setResult({ path,error:errText(e) }); });
    const timer = interval && window.setTimeout(()=>setN(x=>x+1),interval);
    return () => { current = false; clearTimeout(timer); };
  },[path,n,interval]);
  return { ...(result.path === path ? result : {}), reload:()=>setN(x=>x+1) };
}
export function useTask() {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const lock = useRef(false);
  async function run(fn) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try { await fn(); } catch (err) { setError(errText(err)); }
    finally { lock.current = false; setBusy(false); }
  }
  return {run,error,busy,clear:()=>setError('')};
}
export function Enter({children, className=''}) {
  const ref = useRef(null);
  useEffect(()=>{
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const a = animate(ref.current,{opacity:[0,1],y:[8,0],duration:290,ease:'outCubic'});
    return ()=>a.revert();
  },[]);
  return <div ref={ref} className={className}>{children}</div>;
}
export function Notice({error,busy,children}) {
  if(error) return <p role="alert" className="ln-err">{error}</p>;
  if(busy) return <p className="ln-row" role="status"><LoaderCircle className="ln-wheel" size={18}/>Please wait…</p>;
  return children || null;
}
export function LoanHeading({children}) {
  return <div className="ln-heading"><h1>{children}</h1>
    <p>Loan previews do not disburse funds or create a repayment obligation.</p></div>;
}
export function Modal({title,close,children}) {
  const ref=useRef(null);
  useEffect(()=>{const dialog=ref.current;dialog.showModal();return ()=>dialog.close();},[]);
  return <dialog ref={ref} onCancel={close} aria-label={title} className="ln-modal">
    <div className="ln-between"><h2>{title}</h2><button className="ln-quiet" aria-label="Close" onClick={close}><X size={20}/></button></div>
    {children}
  </dialog>;
}
export function Facts({items,className=''}) {
  return <dl className={`ln-facts ${className}`}>{items.map(([key,value])=><div key={key}><dt>{key}</dt><dd className={String(value).length>20?'ln-long':''}>{value ?? '—'}</dd></div>)}</dl>;
}
export function ProfileFacts({profile:p, customerRef}) {
  return <Facts items={[['Applicant',p.name],['Account','•••• '+p.ending],
    ...(customerRef?[['Customer',customerRef]]:[]),['Date of birth',day(p.birth)],
    ['PAN',p.panMasked||'Not on file'],['Father’s name',p.fatherName||'Not on file'],
    ['Mother’s name',p.motherName||'Not on file'],['Registered email',p.email],['Mobile',p.phone],
    ['Address',p.address],['State',p.state],['Occupation',p.occupation||'Not on file']]}/>;
}
export function Clauses({terms,expanded=false}) {
  return <details className="ln-terms" open={expanded}><summary>Terms and conditions · {terms.version}</summary>
    {terms.clauses.map(([title,body],i)=><section key={title}><h4>{i+1}. {title}</h4><p>{body}</p></section>)}
  </details>;
}
export function BalanceChart({values}) {
  const [focus,setFocus] = useState(null);
  const n = values.length - 1;
  const index = focus === null ? Math.floor(n/2) : Math.min(focus,n);
  const point = i => [12 + i / n * 496, 156 - values[i] * 138 / values[0]];
  const line = values.map((_,i)=>point(i).join(',')).join(' ');
  const [x,y] = point(index);
  return <div className="ln-graph">
    <div className="ln-between"><span>Balance after month {index}</span><strong>{money(values[index])}</strong></div>
    <svg viewBox="0 0 520 166" role="img" aria-label="Outstanding principal by month">
      {[18,64,110,156].map(v=><path key={v} d={'M12 '+v+' H508'} stroke="currentColor" opacity=".14" strokeDasharray="4 4" />)}
      <polygon points={'12,156 '+line+' 508,156'} fill="currentColor" opacity=".085" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
      <path d={'M'+x+' '+y+' V156'} stroke="currentColor" strokeDasharray="3 3" />
      <circle cx={x} cy={y} r="6" fill="currentColor" stroke="var(--paper)" strokeWidth="3"/>
    </svg>
    <input type="range" aria-label="Inspect balance by month" min="0" max={n} value={index} onChange={e=>setFocus(+e.target.value)}/>
    <div className="ln-between"><span>Start</span><span>{n} months</span></div>
  </div>;
}
export function Schedule({loan:l}) {
  if(!l.offer) return null;
  const o=l.offer;
  return <div className="ln-stack">
    <Facts items={[['Regular EMI',money(o.emi)],['Final EMI',money(o.rows.at(-1).due)],['Total interest',money(o.interest)],['Total repayment',money(o.total)],
      ['Estimated APR',o.apr.toFixed(2)+'%'],['Effective annual rate',o.effective.toFixed(2)+'%'],['Processing fee','$0.00'],['Failed auto-debit',money(o.bounceFee)+' once per EMI'],
      ['First payment',day(o.rows[0].date)],['Final payment',day(o.rows.at(-1).date)],['Automatic payment',l.automatic?'10 am IST':'Off'],['Offer valid until',moment(l.offerUntil)]]}/>
    <details className="ln-terms" open={['approved','active'].includes(l.status)}><summary>Repayment schedule · {l.months} months</summary>
      <div className="ln-scroll" role="region" aria-label="Monthly principal and interest" tabIndex={0}>
        <table><thead><tr>{['Due date','Principal','Interest','EMI','Return fee','Balance','Status'].map(c=><th key={c}>{c}</th>)}</tr></thead>
          <tbody>{o.rows.map(r=><tr key={r.n}><td>{day(r.date)}</td>{[r.principal,r.interest,r.due,r.fee,r.outstanding].map((v,i)=><td key={i}>{money(v)}</td>)}<td>{r.status} {r.paidAt ? day(r.paidAt):''}</td></tr>)}</tbody>
        </table>
      </div>
    </details>
    {!!l.activity?.length && <details className="ln-terms"><summary>Loan activity · {l.activity.length}</summary>
      {l.activity.map((e,i)=><p key={i}>{moment(e.at)} · {e.kind==='test_funding'?'Preview top-up':e.kind} · {money(e.fee || e.amount)} {e.n ? ' · EMI '+e.n:''}</p>)}
    </details>}
  </div>;
}
const asMoney = new Set(['income','commitments','deposit','turnover','cost']);
const fieldNames = { work:'Income type',employer:'Income source',income:'Monthly net income',commitments:'Current monthly payments',residence:'Country of residence',incomeCurrency:'Income currency',purpose:'Purpose',entity:'Legal business name',structure:'Entity type',years:'Years trading',gst:'GST status',turnover:'Annual turnover',industry:'Industry',property:'Property',vehicle:'Vehicle',cost:'Cost or appraisal',weight:'Net weight in grams',asset:'Gold details',school:'Institution',course:'Course',deposit:'Own contribution' };
export function ApplicationDetails({loan:l,admin=false}) {
  const {run,busy,error}=useTask();
  const p=l.form.profile;
  const download = file => run(async()=>{
    const res=await api.get((admin?'/admin':'')+'/loans/'+l.id+'/files/'+file.kind,{responseType:'blob'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(res.data);
    a.download=l.reference+'-'+file.kind+(res.data.type.includes('pdf')?'.pdf':'.jpg');
    a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  });
  return <details open={admin && l.status==='submitted'} className="ln-terms">
    <summary>Application and documents</summary>
    <ProfileFacts profile={p} customerRef={l.form.customerRef}/>
    <Facts items={Object.entries(l.form.fields).map(([k,v])=>[fieldNames[k]||k,asMoney.has(k)?money(v):v])} />
    {l.files.filter(f=>f.kind!=='signature'||l.signedAt).map(f=><button className="ln-file" type="button" key={f.kind} disabled={busy} onClick={()=>download(f)}><ArrowDownToLine size={16}/>{f.label}</button>)}
    <Notice busy={busy} error={error}/>
    {l.signedAt && <p className="ln-row"><CircleCheck size={16}/>Confirmed {moment(l.signedAt)}</p>}
  </details>;
}
export function Contract({loan:l}) {
  const download = () => {
    const lines=['LOAN PREVIEW · No funds are disbursed and no payment is owed.',l.label+' loan · '+l.reference,l.form.profile.name+' · account ending '+l.form.profile.ending,
      money(l.amount)+' at '+l.bps/100+'% fixed for '+l.months+' months', 'APR estimate '+l.offer.apr+'% · Total '+money(l.offer.total)+' · Interest '+money(l.offer.interest),
      'Application '+moment(l.applicationAt)+' · Signed '+moment(l.signedAt),'Initial automatic debit '+(l.initialAutomatic?'yes':'no'),
      'Agreement reference '+l.acceptanceHash, 'Signature digest '+l.files.find(f=>f.kind==='signature')?.checksum,
      ...l.terms.clauses.map(([title,text])=>title+'\n'+text), 'Date (IST) | Principal | Interest | EMI | Scheduled balance',
      ...l.offer.rows.map(r=>[r.date,...[r.principal,r.interest,r.due,r.outstanding].map(money)].join(' | '))];
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([lines.join('\n\n')],{type:'text/plain'}));
    a.download=l.reference+'-agreement.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  };
  return <><Schedule loan={l}/><Clauses terms={l.terms}/>{l.signedAt && <button className="ln-file" onClick={download}><ArrowDownToLine size={16}/>Download accepted agreement</button>}</>;
}
