import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, UserRound, Building2, Home, CarFront, GraduationCap, Gem } from 'lucide-react';
import PageTransition from '../../components/public/PageTransition';
import { BalanceChart, Modal, Notice, money, useData, Enter } from '../../loans/shared';
import '../../loans/loans.css';

const icons = { personal: UserRound, business: Building2, home: Home, car: CarFront, education: GraduationCap, gold: Gem };
function Planner({catalog}) {
  const [key,setKey]=useState('personal');
  const [amount,setAmount]=useState('15000');
  const [term,setTerm]=useState(36);
  const [dialog,setDialog]=useState('');
  const p=catalog.products.find(item=>item.key===key);
  const principal = Math.round(Number(amount)*100);
  const ok = principal>=100000 && principal<=500000000 && /^\d+(\.\d{1,2})?$/.test(amount);
  const rate = p.bps/120000;
  const emi = Math.round((ok?principal:0)*rate/(1-(1+rate)**-term));
  const values = [ok?principal:0];
  for(let i=1;i<=term;i++) {
    const remaining=values.at(-1);
    values.push(i===term?0:remaining+Math.round(remaining*rate)-emi);
  }
  const cost = values.slice(0,-1).reduce((sum,v)=>sum+Math.round(v*rate),0);
  function start(){
    sessionStorage.setItem('loan-plan',JSON.stringify({key,amount,term}));
    setDialog('');
  }
  return <>
    <div className="ln-hero">
      <div className="ln-stack">
        <div className="ln-section">Loans <span>/</span> USD planner</div>
        <h1>Plan your monthly payment</h1>
        <p>Compare six loan types, review the paperwork and see how much interest you would pay.</p>
        <div className="ln-actions"><button className="ln-primary" disabled={!ok || !catalog.enabled} onClick={()=>setDialog('apply')}>Apply for a loan <ArrowRight size={18}/></button>
          <Link className="ln-link" to="/dashboard/loans">My loans</Link></div>
        <small>{catalog.enabled?'Applications use a separate USD test ledger. No real funds are issued.':'Applications are paused. You can still compare monthly payments.'}</small>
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
        <div><h3>What to prepare</h3><p>Verified Alister account, income proof and six months of statements. Use sample copies. Salaried applicants can use payslips or Form 16. Self-employed applicants should prepare tax returns and financial statements.</p>
          {p.documents.map(([k,v])=><div key={k}>· {v}</div>)}</div>
        <button className="ln-primary" disabled={!ok||!catalog.enabled} onClick={()=>setDialog('apply')}>Apply <ArrowRight size={16}/></button>
      </div>
    </section>
    {dialog && <Modal title={dialog==='apply'?'Are you an Alister customer?':'An Alister account is required'} close={()=>setDialog('')}>
      {dialog==='apply'?<><p>Use your own verified Alister account to apply for a {p.label.toLowerCase()} loan.</p>
        <div className="ln-stack"><Link className="ln-primary" to="/dashboard/loans/apply" onClick={start}>Yes, continue with my account</Link>
          <button className="ln-outline" onClick={()=>setDialog('new')}>No, I’m a new customer</button></div></>:
        <><p>After account setup and KYC approval, return to Loans to apply. You can use the calculator without an account.</p>
          <div className="ln-actions"><Link className="ln-primary" to="/open-account">Open an account</Link><button className="ln-outline" onClick={()=>setDialog('')}>Back to calculator</button></div></>}
    </Modal>}
  </>;
}

export default function LoansPage() {
  const catalog=useData('/loans/catalog');
  return <PageTransition title="Loans — Alister Bank" description="Plan monthly payments in USD and review loan application requirements.">
    <div className="ln ln-public"><Notice error={catalog.error} busy={!catalog.value}/>{catalog.value && <Planner catalog={catalog.value}/>}</div>
  </PageTransition>;
}
