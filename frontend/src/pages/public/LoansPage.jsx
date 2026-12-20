import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { ArrowRight, UserRound, Building2, Home, CarFront, GraduationCap, Gem } from 'lucide-react';
import PageTransition from '../../components/public/PageTransition';
import { BalanceChart, Modal, Notice, money, useData, Enter } from '../../loans/shared';
import '../../loans/loans.css';
import { projection } from '../../loans/estimate';
import Apply from '../../loans/Apply';

const icons = { personal: UserRound, business: Building2, home: Home, car: CarFront, education: GraduationCap, gold: Gem };
function Planner({catalog}) {
  const signedIn=useSelector(state=>state.auth.isAuthenticated);
  const [key,setKey]=useState('personal');
  const [amount,setAmount]=useState('15000');
  const [term,setTerm]=useState(36);
  const [dialog,setDialog]=useState('');
  const p=catalog.products.find(item=>item.key===key);
  const principal = Math.round(Number(amount)*100);
  const ok = principal>=100000 && principal<=500000000 && /^\d+(\.\d{1,2})?$/.test(amount);
  const { emi, values, cost } = projection(ok ? principal : 0, p.bps, term);
  function start(){
    try { sessionStorage.setItem('loan-plan',JSON.stringify({key,amount,term})); } catch { /* allow private browsing */ }
    setDialog('');
  }
  return <>
    <div className="ln-hero">
      <div className="ln-stack">
        <div className="ln-section">Loan simulation <span>/</span> USD planner</div>
        <h1>Plan your monthly payment</h1>
        <p>Compare six loan types, review the paperwork and see how much interest you would pay.</p>
        <div className="ln-actions"><button className="ln-primary" disabled={!ok || !catalog.enabled} onClick={()=>setDialog('apply')}>Apply for a loan <ArrowRight size={18}/></button>
          <Link className="ln-link" to="/dashboard/loans">My loans</Link></div>
        <small>{catalog.enabled?'No money is lent or owed.':'Applications are paused. You can still compare monthly payments.'}</small>
      </div>
      <section className="ln-panel ln-stack">
        <div className="ln-between"><h2>{p.label} loan</h2><span>{p.bps/100}% fixed</span></div>
        <div className="ln-fields">
          <label>Amount (USD)<input type="number" min="1000" max="5000000" step=".01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
          <label>Term in months<select value={term} onChange={e=>setTerm(+e.target.value)}>{Array.from({length:p.maxMonths/12},(_,i)=><option key={i}>{12*(i+1)}</option>)}</select></label>
        </div>
        {ok ? <Enter key={key} className="ln-stack">
          <div className="ln-between ln-totals"><div><span>Monthly EMI</span><div className="ln-big">{money(emi)}</div></div><div><span>Interest</span><strong>{money(cost)}</strong></div></div>
          <BalanceChart values={values}/>
          <div className="ln-between"><span>Estimated total repayment</span><strong>{money(principal+cost)}</strong></div>
        </Enter> : <p role="alert">Enter $1,000 to $5,000,000 with up to two decimal places.</p>}
      </section>
    </div>
    <section className="ln-stack">
      <h2>Choose a loan</h2>
      <div className="ln-types">{catalog.products.map(item=>{
        const Icon=icons[item.key];
        return <button aria-pressed={p.key===item.key} key={item.key} onClick={()=>{setKey(item.key);setTerm(t=>Math.min(t,item.maxMonths));}}>
          <Icon size={21}/><strong>{item.label}</strong><span>{item.bps/100}% per year</span></button>;
      })}</div>
      <div className="ln-panel ln-requirements"><div><h3>{p.label} loan</h3><p>{p.description}</p><p>12–{p.maxMonths} monthly payments</p></div>
        <div><h3>What to prepare</h3><p>Your Alister account number and access to your registered email. For the simulation, use fictional income records and six months of example statements.</p>
          {p.documents.map(([k,v])=><div key={k}>· {v}</div>)}</div>
        <button className="ln-primary" disabled={!ok||!catalog.enabled} onClick={()=>setDialog('apply')}>Apply <ArrowRight size={16}/></button>
      </div>
    </section>
    {dialog && <Modal title={dialog==='apply'?'Do you have an Alister Bank account?':'An Alister account is required'} close={()=>setDialog('')}>
      {dialog==='apply'?
        <div className="ln-stack ln-choices"><Link className="ln-primary" to={signedIn?'/dashboard/loans/apply':'/loans/apply'} onClick={start}>Yes</Link>
          <button className="ln-outline" onClick={()=>setDialog('new')}>No</button></div>:
        <><p>Only existing Alister Bank customers can apply. Open an account and complete verification first.</p>
          <div className="ln-actions"><Link className="ln-primary" to="/open-account">Open an account</Link><button className="ln-outline" onClick={()=>setDialog('')}>Back to calculator</button></div></>}
    </Modal>}
  </>;
}

function Calculator() {
  const catalog=useData('/loans/catalog');
  return <PageTransition title="Loans — Alister Bank" description="Plan monthly payments in USD and review loan application requirements.">
    <div className="ln ln-public"><Notice error={catalog.error} busy={!catalog.value}/>{catalog.value && <Planner catalog={catalog.value}/>}</div>
  </PageTransition>;
}
export default function LoansPage({apply}) {
  if (!apply) return <Calculator/>;
  return <PageTransition title="Loan application — Alister Bank" description="Verify your account and complete your loan simulation.">
    <Apply guest/>
  </PageTransition>;
}
