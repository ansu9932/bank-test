import React,{useState} from 'react';
import { ArrowLeft, RefreshCw, ChevronRight } from 'lucide-react';
import { ApplicationDetails, Contract, Enter, Modal, Notice, Facts, labels, money, moment, day, post, useData, useTask, LoanHeading } from './shared';
import './loans.css';
import { monthlyPayment } from './estimate';

function Review({id,back}){
  const {value:l,error,reload}=useData('/admin/loans/'+id);
  const task=useTask();
  const [decision,setDecision]=useState('approve');
  const [reason,setReason]=useState('');
  const [reviewed,setReviewed]=useState(false);
  const [principalReturn,setPrincipalReturn]=useState(null);
  const submit=e=>{
    e.preventDefault();
    task.run(async()=>{
      await post('/admin/loans/'+id+'/review',{decision,reason,reviewed});
      reload();
    });
  };
  if(!l) return <><button onClick={back} className="ln-quiet">Back to applications</button><Notice error={error} busy/></>;
  const {income,commitments}=l.form.fields;
  const emi=l.emi||monthlyPayment(l.amount,l.bps,l.months);
  const canReturnPrincipal=l.status==='active' && l.summary.inCooling;
  const closePrincipalReturn=()=>{
    task.clear();
    setPrincipalReturn(null);
  };
  return <Enter className="ln-stack">
    <div className="ln-between"><button onClick={back} className="ln-quiet"><ArrowLeft size={16}/>Applications</button>
      <span className="ln-status">{labels[l.status]}</span></div>
    <LoanHeading>{l.name}</LoanHeading>
    <div className="ln-panel ln-stack">
      <div className="ln-between ln-overview-head"><div><span>{l.label} · {l.reference}</span><div className="ln-big">{money(l.amount)}</div></div><strong>{l.bps/100}% · {l.months} months</strong></div>
      <Facts className="ln-metrics" items={[['Received',moment(l.submittedAt)],['Income per month',money(income)],['Other monthly debt',money(commitments)],['Estimated EMI',money(emi)],
        ['Debt payments / income',((emi+commitments)/income*100).toFixed(1)+'%'],['Remaining after debt',money(income-emi-commitments)],
        ...(l.fundedAt?[['Preview balance',money(l.balance)],['Outstanding',money(l.summary.outstanding)],['Last payment',moment(l.summary.lastAt)],
          ['Due date',day(l.summary.nextDate)],['Total due',money(l.summary.totalDue)],['Overdue',money(l.summary.overdue)],['Returned debits',l.summary.returns]]:[])]}/>
      {l.reason && <p>Decision reason · {l.reason}</p>}
      {l.mailPending && <p>Notification queued. Delivery will be retried.</p>}
      {canReturnPrincipal && <div className="ln-actions">
        <button type="button" className="ln-outline" disabled={task.busy}
          onClick={()=>setPrincipalReturn({amount:l.summary.payoff,n:l.summary.nextN})}>Return principal</button>
      </div>}
    </div>
    <ApplicationDetails loan={l} admin/>
    <div className="ln-panel ln-stack"><h2>{l.offer?'Agreement and payments':'Application terms'}</h2><Contract loan={l}/></div>
    {l.status==='submitted' && <form className="ln-panel ln-stack" onSubmit={submit}>
      <h2>Review decision</h2>
      <label>Decision<select value={decision} onChange={e=>setDecision(e.target.value)}><option value="approve">Approve application</option><option value="decline">Decline application</option></select></label>
      {decision==='approve'?<><label className="ln-check"><input type="checkbox" required checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I reviewed the documents, purpose, currency risk and ability to repay.</label>
        <p>Approval sends a decision and an agreement email. Confirmation updates the customer’s loan preview. No funds are disbursed.</p></>:
        <label>Specific reason for the customer<textarea required minLength={2} maxLength={140} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
      <Notice error={task.error} busy={task.busy}/>
      <button disabled={task.busy} className="ln-primary">{decision==='approve'?'Approve and send agreement':'Decline and notify'}</button>
    </form>}
    {principalReturn && <Modal title="Return principal?" close={closePrincipalReturn}>
      <p>This records {money(principalReturn.amount)} against the preview balance and closes {l.reference}. No funds move through a bank account.</p>
      <Notice error={task.error} busy={task.busy}/>
      <div className="ln-actions">
        <button type="button" className="ln-primary" disabled={task.busy} onClick={()=>task.run(async()=>{
          await post('/admin/loans/'+id+'/return-principal',principalReturn);
          closePrincipalReturn();
          reload();
        })}>Confirm return</button>
        <button type="button" className="ln-outline" disabled={task.busy} onClick={closePrincipalReturn}>Go back</button>
      </div>
    </Modal>}
  </Enter>;
}
export default function AdminLoans(){
  const [id,setId]=useState('');
  const [query,setQuery]=useState('');
  const [status,setStatus]=useState('');
  const {value,error,reload}=useData(id?null:'/admin/loans');
  const all=value?.items||[];
  const budget=value?.budget;
  const used=budget?.limit?budget.committed/budget.limit:0;
  const search=query.trim().toLowerCase();
  const items=all.filter(l=>(!status||status===l.status)&&[l.name,l.customerRef,l.reference,l.label].some(v=>v?.toLowerCase().includes(search)));
  return <main className="ln ln-admin ln-stack">
    {id?<Review id={id} back={()=>setId('')}/>:<>
      <header className="ln-between ln-page-head"><LoanHeading>Loan applications</LoanHeading><button type="button" onClick={reload} className="ln-outline"><RefreshCw size={16}/>Refresh</button></header>
      {budget && <section className="ln-panel ln-stack" aria-labelledby="approval-budget-heading">
        <div className="ln-between"><h2 id="approval-budget-heading">Lending approval limit</h2>
          {budget.limit>0 && <span>{used.toLocaleString('en-US',{style:'percent',maximumFractionDigits:5})} used</span>}</div>
        <Facts className="ln-metrics ln-metrics-three" items={[
          ['Limit (USD)',money(budget.limit)],
          ['Committed principal',money(budget.committed)],
          ['Remaining approval capacity',money(budget.remaining)],
        ]}/>
        {budget.limit>0 && <progress className="ln-budget-progress" aria-label="Share of lending approval limit used"
          max={budget.limit} value={Math.min(budget.committed,budget.limit)}/>}
        <p>Open approvals and loans reserve the original principal until cancellation or repayment. Live disbursements require a funded provider.</p>
      </section>}
      <Notice busy={!value} error={error}/>
      {value && <>
        <Facts className="ln-metrics" items={[
          ['Awaiting review',all.filter(l=>l.status==='submitted').length],['Active loans',all.filter(l=>l.status==='active').length],
          ['Customers with recorded credits',new Set(all.filter(l=>l.fundedAt).map(l=>l.customerId)).size],
          ['Total overdue',money(all.reduce((s,l)=>s+l.summary.overdue,0))],
        ]}/>
        <div className="ln-panel ln-fields ln-register-filters">
          <label>Find an application<input type="search" placeholder="Name, customer ID or loan reference" value={query} onChange={e=>setQuery(e.target.value)}/></label>
          <label>Status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">All applications</option>
            {Object.entries(labels).filter(([k])=>!['verifying','cancelled'].includes(k)).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        <section className="ln-data-list ln-data-list-admin" aria-label="Application register">
          {!!items.length && <div className="ln-data-grid ln-data-header" aria-hidden="true"><span>Customer</span><span>Loan and date</span><span>Amount and term</span><span>Status and rate</span></div>}
          {!items.length ? <p className="ln-list-empty">No matching applications</p> : <ul>
            {items.map(l=><li key={l.id}><button type="button" className="ln-data-grid ln-data-row" onClick={()=>setId(l.id)}>
              <span className="ln-data-cell"><strong>{l.name}</strong><span className="ln-reference">{l.customerRef}</span></span>
              <span className="ln-data-cell ln-data-mobile-end"><strong>{l.label} loan</strong><span className="ln-reference">{l.reference} · {day(l.submittedAt)}</span></span>
              <span className="ln-data-cell"><strong>{money(l.amount)}</strong><span>{l.months} months</span></span>
              <span className="ln-data-cell ln-data-mobile-end"><span className="ln-state-chip">{labels[l.status]}</span>
                <span>{l.summary.overdue ? money(l.summary.overdue)+' overdue' : l.bps/100+'% fixed'}</span></span>
              <ChevronRight className="ln-data-arrow" size={18} aria-hidden="true"/>
            </button></li>)}
          </ul>}
        </section>
      </>}
    </>}
  </main>;
}
