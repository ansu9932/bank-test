import React,{useState} from 'react';
import { ArrowLeft, RefreshCw, ChevronRight } from 'lucide-react';
import { ApplicationDetails, Contract, Enter, Notice, Facts, labels, money, moment, day, post, useData, useTask, LoanHeading } from './shared';
import './loans.css';
import { monthlyPayment } from './estimate';

function Review({id,back}){
  const {value:l,error,reload}=useData('/admin/loans/'+id);
  const task=useTask();
  const [decision,setDecision]=useState('approve');
  const [reason,setReason]=useState('');
  const [reviewed,setReviewed]=useState(false);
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
  return <Enter className="ln-stack">
    <div className="ln-between"><button onClick={back} className="ln-quiet"><ArrowLeft size={16}/>Applications</button>
      <span className="ln-status">{labels[l.status]}</span></div>
    <LoanHeading>{l.name}</LoanHeading>
    <div className="ln-panel ln-stack">
      <div className="ln-between"><div><span>{l.label} · {l.reference}</span><div className="ln-big">{money(l.amount)}</div></div><strong>{l.bps/100}% · {l.months} months</strong></div>
      <Facts items={[['Received',moment(l.submittedAt)],['Income per month',money(income)],['Other monthly debt',money(commitments)],['Estimated EMI',money(emi)],
        ['Debt payments / income',((emi+commitments)/income*100).toFixed(1)+'%'],['Remaining after debt',money(income-emi-commitments)],
        ...(l.fundedAt?[['Simulated balance',money(l.balance)],['Outstanding',money(l.summary.outstanding)],['Last payment',moment(l.summary.lastAt)],
          ['Due date',day(l.summary.nextDate)],['Total due',money(l.summary.totalDue)],['Overdue',money(l.summary.overdue)],['Returned debits',l.summary.returns]]:[])]}/>
      {l.reason && <p>Decision reason · {l.reason}</p>}
      {l.mailPending && <p>Notification queued. Delivery will be retried.</p>}
    </div>
    <ApplicationDetails loan={l} admin/>
    <div className="ln-panel ln-stack"><h2>{l.offer?'Agreement and payments':'Application terms'}</h2><Contract loan={l}/></div>
    {l.status==='submitted' && <form className="ln-panel ln-stack" onSubmit={submit}>
      <h2>Review decision</h2>
      <label>Decision<select value={decision} onChange={e=>setDecision(e.target.value)}><option value="approve">Approve application</option><option value="decline">Decline application</option></select></label>
      {decision==='approve'?<><label className="ln-check"><input type="checkbox" required checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I reviewed the documents, purpose, currency risk and ability to repay.</label>
        <p>Approval sends the customer a decision and then a separate agreement email. The simulated credit follows confirmation of the agreement.</p></>:
        <label>Specific reason for the customer<textarea required minLength={2} maxLength={140} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
      <Notice error={task.error} busy={task.busy}/>
      <button disabled={task.busy} className="ln-primary">{decision==='approve'?'Approve and send agreement':'Decline and notify'}</button>
    </form>}
  </Enter>;
}
export default function AdminLoans(){
  const [id,setId]=useState('');
  const [query,setQuery]=useState('');
  const [status,setStatus]=useState('');
  const {value,error,reload}=useData(id?null:'/admin/loans');
  const all=value?.items||[];
  const budget=value?.budget;
  const items=all.filter(l=>(!status||status===l.status)&&[l.name,l.customerRef,l.reference,l.label].some(v=>v.toLowerCase().includes(query.trim().toLowerCase())));
  return <main className="ln ln-admin ln-stack">
    {id?<Review id={id} back={()=>setId('')}/>:<>
      <div className="ln-between"><LoanHeading>Loan applications</LoanHeading><button onClick={reload} className="ln-quiet"><RefreshCw size={16}/>Refresh</button></div>
      {budget && <section className="ln-panel ln-stack" aria-labelledby="approval-budget-heading">
        <h2 id="approval-budget-heading">Lending approval limit</h2>
        <Facts items={[
          ['Limit (USD)',money(budget.limit)],
          ['Committed principal',money(budget.committed)],
          ['Remaining approval capacity',money(budget.remaining)],
        ]}/>
        <p>Open approvals and loans reserve the original principal until cancellation or repayment. Live disbursements require a funded provider.</p>
      </section>}
      <Facts items={[['Awaiting review',all.filter(l=>l.status==='submitted').length],['Active loans',all.filter(l=>l.status==='active').length],
        ['Funded customers',new Set(all.filter(l=>l.fundedAt).map(l=>l.customerId)).size],['Total overdue',money(all.reduce((s,l)=>s+l.summary.overdue,0))]]}/>
      <div className="ln-fields"><label>Find an application<input type="search" placeholder="Name, customer ID or loan reference" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <label>Status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">All applications</option>
          {Object.entries(labels).filter(([k])=>!['verifying','cancelled'].includes(k)).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></div>
      <Notice busy={!value} error={error}/>
      {value && <div className="ln-register">
        {!items.length&&<p>No matching applications</p>}
        {items.map(l=><button key={l.id} className="ln-register-row" onClick={()=>setId(l.id)}>
          <div><strong>{l.name}</strong><span>{l.customerRef} · {l.fundedCount} funded</span></div>
          <div><strong>{l.label} · {l.reference}</strong><span>{day(l.submittedAt)}</span></div>
          <div><strong>{money(l.amount)}</strong><span>{l.months} months</span></div>
          <div><strong>{labels[l.status]}</strong><span>{l.summary.overdue ? money(l.summary.overdue)+' overdue' : l.bps/100+'% fixed'}</span></div>
          <ChevronRight size={18}/>
        </button>)}
      </div>}
    </>}
  </main>;
}
