import React,{useState} from 'react';
import { monthlyPayment } from './estimate';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CircleCheck } from 'lucide-react';
import { Enter, Notice, useTask, useData, post, Facts, day, Clauses, LedgerNote, money } from './shared';

function savedPlan(){
  try {return JSON.parse(sessionStorage.getItem('loan-plan'))||{};}catch{return {};}
}
function Input({name,label,form,update,type,options}) {
  const props = { name, value:form[name] ?? '', onChange:e=>update(name,e.target.value),required:true };
  return <label>{label}{options ?
    <select {...props}><option value="">Choose…</option>{options.map(option=><option key={option}>{option}</option>)}</select> :
    type ? <input {...props} type="number" min={type==='money'?0.01:type==='term'?12:0} max={type==='years'?150:type==='term'?360:999999999} step={['years','term'].includes(type)?1:0.01}/> :
    <input {...props} minLength={2} maxLength={140}/>}</label>;
}
export default function Apply(){
  const cat=useData('/loans/catalog');
  const navigate=useNavigate();
  const task=useTask();
  const [profile,setProfile]=useState();
  const [step,setStep]=useState(0);
  const [form,setForm]=useState(()=>{const p=savedPlan();return {product:p.key||'personal',amount:p.amount||'',months:p.term||36,
    accountNumber:'',commitments:'0',work:'Salaried',incomeCurrency:'USD'};});
  const [files,setFiles]=useState({});
  if(!cat.value) return <Notice error={cat.error} busy/>;
  const c=cat.value;
  const product=c.products.find(p=>p.key===form.product)||c.products[0];
  const fields=[['purpose','Loan purpose'],['residence','Country of residence'],['work','Employment',null,['Salaried','Self-employed','Other income']],
    ['employer','Employer or income source'],['income','Monthly net income (USD equivalent)','money'],
    ['incomeCurrency','Income currency',null,['INR','USD','EUR','GBP','AED','NPR','BDT','BTN','CAD','AUD','SGD']],
    ['commitments','Current monthly debt payments (USD)','zero'],...product.fields];
  const documents=[...c.common,...product.documents.filter(([k])=>k!=='gstReturns'||form.gst==='Registered'),
    ...(form.work==='Self-employed'&&product.key!=='business'?[['returns','Two years of returns and financial statements']]:[])];
  const update=(name,value)=>setForm(f=>({...f,[name]:value}));
  const go=value=>{setStep(value);window.scrollTo({top:0});};
  const submit=e=>{
    e.preventDefault();
    task.run(async()=>{
      if(step===0){
        const data=await post('/loans/profile',{accountNumber:form.accountNumber});
        setProfile(data); setForm(f=>({...f,residence:data.country,entity:data.business||'',employer:f.employer||data.business||''})); go(1);
      } else if(step===1) go(2);
      else {
        const payload=new FormData();
        payload.append('form',JSON.stringify({ ...form,accepted:c.version,policy:c.policy }));
        for(const [k] of documents) payload.append(k,files[k]);
        const result=await post('/loans',payload);
        sessionStorage.removeItem('loan-plan');
        navigate('/dashboard/loans',{replace:true,state:{id:result.id,delivery:result.delivered}});
      }
    });
  };
  const emi=monthlyPayment(Math.round(Number(form.amount)*100),product.bps,Number(form.months));
  return <main className="ln ln-stack">
    <Link className="ln-link" to="/dashboard/loans"><ArrowLeft size={16}/> My loans</Link>
    <h1>Apply for a loan</h1>
    <LedgerNote/>
    <ol className="ln-steps">{['Account','Loan details','Documents','Email code'].map((name,i)=>
      <li key={name} aria-current={i===step?'step':undefined} className={i<=step?'ln-on':''}>{i<step?<CircleCheck size={16}/>:i+1} <span>{name}</span></li>)}</ol>
    <form onSubmit={submit} className="ln-stack">
      <Enter key={step} className="ln-panel ln-stack">
        {step===0 && <>
          <h2>Confirm your account</h2><p>Only the account on your signed-in profile can be used. You can find its number on your dashboard.</p>
          <label>Alister account number<input required name="accountNumber" value={form.accountNumber} inputMode="numeric" autoComplete="off" pattern="[0-9]{8,20}" maxLength={20} onChange={e=>update('accountNumber',e.target.value.replace(/\s/g,''))}/></label>
        </>}
        {step===1 && <>
          <h2>Verified profile</h2>
          <Facts items={[['Applicant',profile.name],['Account','•••• '+profile.ending],['Date of birth',day(profile.birth)],
            ['Registered email',profile.email],['Mobile',profile.phone],['Address',profile.address],['State',profile.state],['Occupation',profile.occupation||'On file']]}/>
          <p>For corrections, <Link to="/dashboard/support">contact Support</Link> before continuing.</p>
          <h2>Amount and purpose</h2>
          <div className="ln-fields">
            <label>Loan type<select name="product" value={product.key} onChange={e=>{
              const item=c.products.find(p=>p.key===e.target.value);
              setForm(f=>({...f,product:item.key,months:Math.min(f.months,item.maxMonths)}));setFiles({});
            }}>{c.products.map(p=><option key={p.key} value={p.key}>{p.label}</option>)}</select></label>
            <label>Requested amount (USD)<input name="amount" required type="number" min={1000} max={5000000} step="0.01" value={form.amount} onChange={e=>update('amount',e.target.value)}/></label>
            <label>Term in months<input name="months" required type="number" min={12} max={product.maxMonths} step={1} value={form.months} onChange={e=>update('months',e.target.value)}/></label>
            {fields.map(([k,label,type,options])=><Input key={k} name={k} form={form} update={update} label={label} type={type} options={k==='gst'?['Registered','Not registered']:options}/>)}
          </div>
          <p>Estimate at {product.bps/100}% fixed · {Number.isFinite(emi)&&emi>0?money(emi):'—'} per month. Use the USD equivalent for all money fields.</p>
        </>}
        {step===2 && <>
          <h2>Review your request</h2>
          <Facts items={[['Applicant',profile.name],['Loan',product.label],['Amount',money(Number(form.amount)*100)],['Term',form.months+' months'],['Annual rate',product.bps/100+'%'],['Estimated EMI',money(emi)]]}/>
          <h2>Supporting documents</h2>
          <p>Choose one sample PDF, JPEG or PNG per item, up to 3 MB each. Use a payslip, tax return or Form 16 for income proof.</p>
          {documents.map(([k,label])=><label className="ln-upload" key={k}>{label}
            <input required={!files[k]} type="file" name={k} accept="image/jpeg,image/png,application/pdf" onChange={e=>setFiles(f=>({...f,[k]:e.target.files[0]}))}/>
            {files[k] && <small>Selected · {files[k].name}</small>}</label>)}
          <Clauses terms={c} expanded/>
          <label className="ln-check"><input required type="checkbox"/>I am authorized to apply and have attached only sample files. I accept the terms and agree to the use of my profile and sample evidence for review.</label>
          <p>We’ll email a code to {profile.email}. Your application reaches the reviewer after you confirm that code.</p>
        </>}
      </Enter>
      <Notice error={task.error} busy={task.busy}/>
      <div className="ln-actions">
        {step>0 && <button type="button" className="ln-outline" disabled={task.busy} onClick={()=>go(step-1)}>Back</button>}
        <button type="submit" className="ln-primary" disabled={task.busy}>{['Verify account','Review documents','Send application code'][step]} <ArrowRight size={16}/></button>
      </div>
    </form>
  </main>;
}
