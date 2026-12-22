import React,{useState} from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, RefreshCw, Plus } from 'lucide-react';
import { useData, useTask, post, money, day, moment, Enter, Notice, Facts, ApplicationDetails, Contract, Modal, labels } from './shared';
import Apply from './Apply';
import './loans.css';

function List({open}){
  const {value,error,reload}=useData('/loans');
  return <div className="ln-stack">
    <header className="ln-between ln-page-head">
      <h1>My loans</h1>
      <button type="button" className="ln-outline ln-icon-button" aria-label="Refresh loans" onClick={reload}><RefreshCw size={18}/></button>
    </header>
    <Notice error={error} busy={!value}/>
    {value && <>
      <section className="ln-panel ln-stack" aria-label="Loan overview">
        <div className="ln-between ln-overview-head">
          <div><span>Preview balance (USD)</span><div className="ln-big">{money(value.balance)}</div><p>No funds move to or from your bank account.</p></div>
          <Link className="ln-primary" to="/dashboard/loans/apply"><Plus size={16}/>Apply for a loan</Link>
        </div>
        <Facts className="ln-metrics" items={[['Principal outstanding',money(value.items.reduce((s,l)=>s+l.summary.outstanding,0))],['Total due',money(value.items.reduce((s,l)=>s+l.summary.totalDue,0))],
          ['Active loans',value.items.filter(l=>l.status==='active').length],['Overdue',money(value.items.reduce((s,l)=>s+l.summary.overdue,0))]]}/>
      </section>
      <section className="ln-records" aria-labelledby="my-loan-records">
        <div className="ln-between"><h2 id="my-loan-records">Loans and applications</h2><span>{value.items.length} {value.items.length===1?'record':'records'}</span></div>
        {value.items.length===0 ? <div className="ln-panel ln-stack"><h3>No applications yet</h3><p>Compare the monthly payments and supporting documents for each loan type.</p><Link className="ln-link" to="/loans">Compare loans <ArrowRight size={16}/></Link></div>
          : <div className="ln-data-list ln-data-list-customer">
            <div className="ln-data-grid ln-data-header" aria-hidden="true"><span>Loan and reference</span><span>Amount</span><span>Terms</span><span>Status</span></div>
            <ul>
              {value.items.map(l=><li key={l.id}><button type="button" className="ln-data-grid ln-data-row" onClick={()=>open(l.id)}>
                <span className="ln-data-cell"><strong>{l.label} loan</strong><span className="ln-reference">{l.reference}</span></span>
                <span className="ln-data-cell ln-data-mobile-end"><strong>{money(l.amount)}</strong></span>
                <span className="ln-data-cell"><strong>{l.bps/100}% fixed</strong><span>{l.months} months</span></span>
                <span className="ln-data-cell ln-data-mobile-end"><span className="ln-state-chip">{labels[l.status]}</span>
                  {l.status==='active' && l.summary.nextDate && <span>Next unpaid {day(l.summary.nextDate)} · {money(l.summary.nextDue)}</span>}</span>
                <ArrowRight className="ln-data-arrow" size={17} aria-hidden="true"/>
              </button></li>)}
            </ul>
          </div>}
      </section>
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
    <p>{l.form.profile.name} · Verified account ending {l.form.profile.ending}. Review the terms and dates above. Your signature records acceptance of this loan preview only.</p>
    <label className="ln-upload">Fictional signature only · JPEG or PNG up to 3 MB<input type="file" required name="signature" accept="image/png,image/jpeg" onChange={e=>setSignature(e.target.files[0])}/></label>
    <label className="ln-check"><input type="checkbox" required/>I confirm the identity details on my verified KYC profile.</label>
    <label className="ln-check"><input type="checkbox" required/>I accept the agreement, costs, payment dates and cancellation terms above.</label>
    <label className="ln-check"><input type="checkbox" checked={automatic} onChange={e=>setAutomatic(e.target.checked)}/>Optional · Record each installment at 10 am IST on its due date using my preview balance. A missed installment adds $5 to the schedule once. I can switch to manual payments.</label>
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
      <section className="ln-panel ln-stack">
        <div className="ln-between ln-overview-head"><div><span className="ln-reference">{l.reference}</span><div className="ln-big">{money(l.amount)}</div></div><strong>{l.bps/100}% fixed · {l.months} months</strong></div>
        <p>No funds move to or from your bank account through this loan preview.</p>
        {l.status==='submitted'&&<p role="status">Application submitted successfully. You’ll receive a decision at your registered email.</p>}
        {l.status==='declined'&&<p role="status">Reason for the decision · {l.reason}. Contact Support to request a review.</p>}
        {l.status==='held'&&<p>Credit has been paused. Contact Support before continuing.</p>}
        {l.status==='scheduled'&&<p role="status">Agreement confirmed. Your loan preview is scheduled to update on {moment(l.creditAt)}.</p>}
        {l.status==='approved'&&<p>Congratulations, your application was approved. Review the agreement before {moment(l.offerUntil)}. Payment dates update if you sign on another day.</p>}
        {l.mailPending&&<p>Your email is queued for delivery.</p>}
        {l.fundedAt && <Facts className="ln-metrics" items={[['Principal outstanding',money(s.outstanding)],['Preview balance',money(l.balance)],['Next unpaid EMI',money(s.nextDue)],
          ['Payment date',day(s.nextDate)],['Total due',money(s.totalDue)],['Overdue',money(s.overdue)],['Last payment',s.lastAt?money(s.lastAmount):'—'],
          ['Paid on',day(s.lastAt)],['Returns',s.returns],['Credited',moment(l.fundedAt)]]}/>}
        {l.status==='active' && <>
          {s.inCooling
            ? <p>The interest-free cancellation window is open. <Link className="ln-link" to="/dashboard/support">Contact Support</Link> with your loan reference to request a return of principal.</p>
            : <p>Full settlement today · {money(s.payoff)}</p>}
          {s.totalDue>l.balance && <><p className="ln-err">Shortfall · {money(s.totalDue-l.balance)}. Your bank balance is unaffected.</p>
            <button className="ln-outline" onClick={()=>ask('cover','Increase the preview balance?',s.totalDue-l.balance)}>Cover preview shortfall</button></>}
          {(s.totalDue>0 || !s.inCooling) && <div className="ln-actions">
            {s.totalDue>0 && <button className="ln-primary" onClick={()=>ask('pay','Pay the oldest unpaid installment?',s.nextDue)}>Pay {money(s.nextDue)}</button>}
            {!s.inCooling && <button className="ln-outline" onClick={()=>ask('payoff','Settle this loan in full?',s.payoff)}>Settle early</button>}
          </div>}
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
        <p>{pending.op==='cover'?money(pending.amount)+' will be added to your preview balance.':pending.amount?money(pending.amount)+' will be deducted from your preview balance.':'This change applies to '+l.reference+'.'}</p>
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
