import React,{useState} from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, RefreshCw, Plus } from 'lucide-react';
import { useData, useTask, post, money, day, moment, Enter, Notice, LedgerNote, Facts, ApplicationDetails, Contract, Modal, labels } from './shared';
import Apply from './Apply';
import './loans.css';

function List({open}){
  const {value,error,reload}=useData('/loans');
  return <div className="ln-stack">
    <div className="ln-between"><h1>My loans</h1><button className="ln-quiet" aria-label="Refresh loans" onClick={reload}><RefreshCw size={18}/></button></div>
    <LedgerNote/>
    <Notice error={error} busy={!value}/>
    {value && <>
      <div className="ln-panel ln-stack">
        <div className="ln-between"><div><span>USD ledger balance</span><div className="ln-big">{money(value.balance)}</div></div>
        <Link className="ln-primary" to="/dashboard/loans/apply"><Plus size={16}/>Apply for a loan</Link></div>
        <Facts items={[['Principal outstanding',money(value.items.reduce((s,l)=>s+l.summary.outstanding,0))],['Total due',money(value.items.reduce((s,l)=>s+l.summary.totalDue,0))],
          ['Active loans',value.items.filter(l=>l.status==='active').length],['Overdue',money(value.items.reduce((s,l)=>s+l.summary.overdue,0))]]}/>
      </div>
      <h2>Loans and applications</h2>
      {value.items.length===0 && <div className="ln-panel ln-stack"><h3>No applications yet</h3><p>Compare the monthly payments and supporting documents for each loan type.</p><Link className="ln-link" to="/loans">Compare loans <ArrowRight size={16}/></Link></div>}
      {value.items.map(l=><button key={l.id} className="ln-panel ln-stack ln-card" onClick={()=>open(l.id)}>
        <div className="ln-between"><strong>{l.label} · {l.reference}</strong><span className="ln-status">{labels[l.status]} <ArrowRight size={14}/></span></div>
        <div className="ln-between"><strong>{money(l.amount)}</strong><span>{l.bps/100}% · {l.months} months</span></div>
        {l.status==='active' && <div className="ln-between"><span>Next unpaid · {day(l.summary.nextDate)}</span><strong>{money(l.summary.nextDue)}</strong></div>}
      </button>)}
    </>}
  </div>;
}
function Signature({loan:l,act,busy}){
  const [signature,setSignature]=useState();
  const [automatic,setAutomatic]=useState(false);
  function sign(e){
    e.preventDefault();
    const files=new FormData();
    files.append('form',JSON.stringify({token:l.offerToken,agree:true,kyc:true,automatic}));
    files.append('signature',signature);
    act('sign',files);
  }
  if(Date.now()>=l.offerUntil)return <p className="ln-err">This offer has expired. Cancel this application and start again.</p>;
  return <form className="ln-panel ln-stack" onSubmit={sign}>
    <h2>Accept the agreement</h2>
    <p>{l.form.profile.name} · Verified account ending {l.form.profile.ending}. Review the terms and dates above. Signing records your consent for the separate test ledger.</p>
    <label className="ln-upload">Sample signature image · JPEG or PNG up to 3 MB<input type="file" required name="signature" accept="image/png,image/jpeg" onChange={e=>setSignature(e.target.files[0])}/></label>
    <label className="ln-check"><input type="checkbox" required/>I confirm the identity details on my verified KYC profile.</label>
    <label className="ln-check"><input type="checkbox" required/>I accept the agreement, costs, payment dates and cancellation terms above.</label>
    <label className="ln-check"><input type="checkbox" checked={automatic} onChange={e=>setAutomatic(e.target.checked)}/>Optional · Collect each EMI at 10 am IST on its due date from my USD test ledger. A failed debit adds $5 once. I can switch to manual payments.</label>
    <button disabled={busy} className="ln-primary">Email agreement code</button>
  </form>;
}
function Verification({loan:l,act,busy}){
  const [code,setCode]=useState('');
  return <form className="ln-panel ln-stack" onSubmit={e=>{e.preventDefault();act('confirm',{code});setCode('');}}>
    <h2>Confirm your {l.status==='signing'?'agreement':'application'}</h2>
    <p>Check {l.form.profile.email}. The code expires at {moment(l.expires)}. Enter it only here.</p>
    <label>Email code<input required inputMode="numeric" autoComplete="one-time-code" value={code} pattern="[0-9]{6}" maxLength={6} onChange={e=>setCode(e.target.value)}/></label>
    <div className="ln-actions"><button className="ln-primary" disabled={busy}>Confirm code</button>
      <button type="button" className="ln-quiet" disabled={busy} onClick={()=>act('resend')}>Resend code</button>
      {l.status==='signing'&&<button type="button" className="ln-quiet" disabled={busy} onClick={()=>act('reset-signature')}>Review again</button>}
    </div>
  </form>;
}
function Detail({id,back,delivery}){
  const [poll,setPoll]=useState(false);
  const {value:l,reload,error}=useData('/loans/'+id,poll?30000:0);
  const {run,error:failure,busy}=useTask();
  const [pending,setPending]=useState(null);
  const [notice,setNotice]=useState(delivery===false?'Email delivery failed. Retry after one minute.':'');
  React.useEffect(()=>setPoll(['submitted','scheduled','active'].includes(l?.status)),[l?.status]);
  const act=(op,body)=>run(async()=>{
    setNotice('');
    const result=await post('/loans/'+id+'/'+op,body);
    if(result.delivered===false)setNotice('Email delivery failed. Retry after one minute.');
    if(op==='resend'&&result.delivered)setNotice('A new code was sent to your registered email.');
    setPending(null);reload();
  });
  const s=l?.summary;
  function ask(op,title,amount) {
    setPending({op,title,amount,n:s.nextN});
  }
  return <div className="ln-stack">
    <div className="ln-between"><button className="ln-quiet" onClick={back}><ArrowLeft size={16}/>My loans</button>
      <button className="ln-quiet" onClick={reload}><RefreshCw size={16}/>Refresh</button></div>
    <Notice error={error} busy={!l}/>
    {l && <Enter key={l.status} className="ln-stack">
      <div className="ln-between"><h1>{l.label} loan</h1><span className="ln-status">{labels[l.status]}</span></div>
      <LedgerNote/>
      <section className="ln-panel ln-stack">
        <div className="ln-between"><div><span>{l.reference}</span><div className="ln-big">{money(l.amount)}</div></div><strong>{l.bps/100}% fixed · {l.months} months</strong></div>
        {l.status==='submitted'&&<p role="status">Application submitted successfully. You’ll receive a decision at your registered email.</p>}
        {l.status==='declined'&&<p role="status">Reason for the decision · {l.reason}. Contact Support to request a review.</p>}
        {l.status==='held'&&<p>Credit has been paused. Contact Support before continuing.</p>}
        {l.status==='scheduled'&&<p role="status">Agreement confirmed. Your separate ledger should be credited within 24 hours. Scheduled for {moment(l.creditAt)}.</p>}
        {l.status==='approved'&&<p>Congratulations, your application was approved. Review the agreement before {moment(l.offerUntil)}. Payment dates update if you sign on another day.</p>}
        {l.mailPending&&<p>Your email is queued for delivery.</p>}
        {l.fundedAt && <Facts items={[['Principal outstanding',money(s.outstanding)],['Ledger balance',money(l.balance)],['Next unpaid EMI',money(s.nextDue)],
          ['Payment date',day(s.nextDate)],['Total due',money(s.totalDue)],['Overdue',money(s.overdue)],['Last payment',s.lastAt?money(s.lastAmount):'—'],
          ['Paid on',day(s.lastAt)],['Returns',s.returns],['Credited',moment(l.fundedAt)]]}/>}
        {l.status==='active' && <>
          <p>{s.inCooling?'Interest-free cancellation window open. ':''}Full settlement today · {money(s.payoff)}</p>
          {s.totalDue>l.balance && <><p className="ln-err">Ledger shortfall · {money(s.totalDue-l.balance)}. Your bank balance is unaffected.</p>
            <button className="ln-outline" onClick={()=>ask('cover','Cover the shortfall with test funds?',s.totalDue-l.balance)}>Add test funds for the shortfall</button></>}
          <div className="ln-actions">{s.totalDue>0 && <button className="ln-primary" onClick={()=>ask('pay','Pay the oldest unpaid installment?',s.nextDue)}>Pay {money(s.nextDue)}</button>}
            <button className="ln-outline" onClick={()=>ask('payoff',s.inCooling?'Return the principal?':'Settle this loan in full?',s.payoff)}>{s.inCooling?'Return principal':'Settle early'}</button></div>
        </>}
      </section>
      {notice&&<p role="status">{notice}</p>}
      {['verifying','signing'].includes(l.status)&&<Verification loan={l} act={act} busy={busy}/>}
      <ApplicationDetails loan={l}/>
      {l.offer && <section className="ln-panel ln-stack"><h2>Agreement and key facts</h2><Contract loan={l}/></section>}
      {l.status==='approved'&&<Signature loan={l} act={act} busy={busy}/>}
      {!pending && <Notice error={failure} busy={busy}/>}
      <div className="ln-actions">
        {l.automatic&&['active','scheduled'].includes(l.status)&&<button className="ln-outline" onClick={()=>ask('manual','Turn off automatic payments?')}>Turn off automatic payments</button>}
        {['verifying','submitted','approved','signing','scheduled','held'].includes(l.status)&&<button className="ln-quiet" onClick={()=>ask('cancel','Cancel this application?')}>Cancel application</button>}
        <Link className="ln-link" to="/dashboard/support">Contact Support</Link>
      </div>
      {pending && <Modal title={pending.title} close={()=>setPending(null)}>
        <p>{pending.op==='cover'?money(pending.amount)+' in test funds will be added. No money will move.':pending.amount?money(pending.amount)+' will be debited from the separate USD test ledger.':'This change applies to '+l.reference+'.'}</p>
        <Notice error={failure} busy={busy}/>
        <div className="ln-actions"><button className="ln-primary" disabled={busy} onClick={()=>act(pending.op,{amount:pending.amount,n:pending.n})}>Confirm</button>
          <button className="ln-outline" onClick={()=>setPending(null)}>Go back</button></div>
      </Modal>}
    </Enter>}
  </div>;
}
export default function CustomerLoans({apply}){
  const { state }=useLocation();
  const navigate=useNavigate();
  if(apply)return <Apply/>;
  const open=id=>navigate('/dashboard/loans',{state:{id}});
  return <main className="ln">{state?.id?<Detail id={state.id} delivery={state.delivery} back={()=>open(null)}/>:<List open={open}/>}</main>;
}
