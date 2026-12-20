import React,{useEffect,useState} from 'react';
import { monthlyPayment } from './estimate';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CircleCheck } from 'lucide-react';
import { Enter, Notice, useTask, useData, post, Facts, ProfileFacts, Clauses, LoanHeading, money } from './shared';

function savedPlan(){
  try {return JSON.parse(sessionStorage.getItem('loan-plan'))||{};}catch{return {};}
}
function Input({name,label,form,update,type,options}) {
  const props = {name,value:form[name]??'',onChange:e=>update(name,e.target.value),required:true};
  return <label>{label}{options ?
    <select {...props}><option value="">Choose…</option>{options.map(option=><option key={option}>{option}</option>)}</select> :
    type ? <input {...props} type="number" min={type==='money'?0.01:0} max={type==='years'?150:999999999} step={type==='years'?1:0.01}/> :
    <input {...props} minLength={2} maxLength={140}/>}</label>;
}

function CodeForm({title,description,confirm,resend,back,failed=false}){
  const [code,setCode]=useState('');
  const [until,setUntil]=useState(()=>Date.now()+60000);
  const [seconds,setSeconds]=useState(60);
  const [again,setAgain]=useState(false);
  const task=useTask();
  useEffect(()=>{
    const timer=setInterval(()=>{
      const left=Math.max(0,Math.ceil((until-Date.now())/1000));
      setSeconds(left);
      if(!left)clearInterval(timer);
    },1000);
    return ()=>clearInterval(timer);
  },[until]);
  const sendAgain=()=>task.run(async()=>{
    const result=await resend();
    if(result?.delivered===false)throw new Error('Email delivery failed. Please retry in one minute.');
    setAgain(true);setCode('');setSeconds(60);setUntil(Date.now()+60000);
  });
  return <form className="ln-panel ln-stack ln-account" onSubmit={e=>{
    e.preventDefault();
    task.run(async()=>{try{await confirm(code);}finally{setCode('');}});
  }}>
    <h2>{title}</h2><p>{description}</p>
    <label>Email code<input className="ln-code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}"
      maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} required/></label>
    <p>Codes expire after 5 minutes. Enter yours only on this page.</p>
    {failed&&!again&&<p className="ln-err">Email delivery failed. Please request a new code.</p>}
    {again&&<p role="status">New code requested. Use the latest email.</p>}
    <Notice busy={task.busy} error={task.error}/>
    <div className="ln-actions">
      <button type="submit" className="ln-primary" disabled={task.busy||code.length!==6}>Confirm code</button>
      <button type="button" className="ln-quiet" disabled={task.busy||seconds>0} onClick={sendAgain}>
        Resend code{seconds?' in '+seconds+'s':''}</button>
    </div>
    {back&&<button className="ln-link" type="button" disabled={task.busy} onClick={back}>Change account number</button>}
  </form>;
}

function AccountStep({guest,verified}){
  const [accountNumber,setNumber]=useState('');
  const [ticket,setTicket]=useState('');
  const task=useTask();
  const start=async()=>{
    const data=await post('/loans/access/start',{accountNumber});
    setTicket(data.ticket);
  };
  if(ticket)return <CodeForm title="Check your email"
    description={'If the account ending in '+accountNumber.slice(-4)+' is eligible, a code will arrive at its registered email. Confirm it to load your details.'}
    confirm={async code=>verified({...await post('/loans/access/verify',{ticket,code}),accountNumber})}
    resend={start} back={()=>setTicket('')}/>;
  return <form className="ln-panel ln-stack ln-account" onSubmit={e=>{
    e.preventDefault();
    task.run(async()=>{
      if(guest) return start();
      verified({accountNumber,profile:await post('/loans/profile',{accountNumber})});
    });
  }}>
    <label>Alister account number<input required name="accountNumber" value={accountNumber} autoComplete="off"
      pattern="[0-9]{8,20}" maxLength={20} inputMode="numeric" disabled={task.busy}
      onChange={e=>setNumber(e.target.value.replace(/[\s-]/g,''))}/></label>
    <p>{guest?'We’ll verify your registered email before filling in your details.':'Use the USD account number shown on your dashboard.'}</p>
    <Notice busy={task.busy} error={task.error}/>
    <button type="submit" className="ln-primary" disabled={task.busy}>Verify account <ArrowRight size={16}/></button>
  </form>;
}

function Details({catalog:c,owner,step,go,back,submitted}){
  const task=useTask();
  const {profile,pass,accountNumber}=owner;
  const [form,setForm]=useState(()=>{
    const plan=savedPlan();
    return {product:plan.key||'personal',amount:plan.amount||'',months:plan.term||36,
      residence:profile.country,entity:profile.business||'',employer:profile.business||'',
      commitments:'0',work:'Salaried',incomeCurrency:'USD'};
  });
  const [files,setFiles]=useState({});
  const product=c.products.find(p=>p.key===form.product)||c.products[0];
  const fields=[['purpose','Loan purpose'],['residence','Country of residence'],['work','Employment',null,['Salaried','Self-employed','Other income']],
    ['employer','Employer or income source'],['income','Monthly net income (USD equivalent)','money'],
    ['incomeCurrency','Income currency',null,['INR','USD','EUR','GBP','AED','NPR','BDT','BTN','CAD','AUD','SGD']],
    ['commitments','Current monthly debt payments (USD)','zero'],...product.fields];
  const documents=[...c.common,...product.documents.filter(([k])=>k!=='gstReturns'||form.gst==='Registered'),
    ...(form.work==='Self-employed'&&product.key!=='business'?[['returns','Two years of returns and financial statements']]:[])];
  const update=(name,value)=>setForm(f=>({...f,[name]:value}));
  const submit=e=>{
    e.preventDefault();
    task.run(async()=>{
      if(step===1)return go(2);
      const payload=new FormData();
      payload.append('form',JSON.stringify({...form,accountNumber,accepted:c.version,policy:c.policy}));
      for(const [k] of documents) payload.append(k,files[k]);
      const result=await post(pass?'/loans/access/submit':'/loans',payload,pass);
      try {sessionStorage.removeItem('loan-plan');}catch{ /* private browsing */ }
      submitted(result);
    });
  };
  const emi=monthlyPayment(Math.round(Number(form.amount)*100),product.bps,Number(form.months));
  return <form onSubmit={submit} className="ln-stack">
    <Enter key={step} className="ln-panel ln-stack">
      {step===1 ? <>
        <h2 className="ln-verified"><CircleCheck size={20}/>Verified profile</h2>
        <ProfileFacts profile={profile}/>
        <p>These details come from your account. For corrections, <Link to={pass?'/contact':'/dashboard/support'}>contact Support</Link>.</p>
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
      </>:<>
        <h2>Review your request</h2>
        <Facts items={[['Applicant',profile.name],['Loan',product.label],['Amount',money(Number(form.amount)*100)],['Term',form.months+' months'],['Annual rate',product.bps/100+'%'],['Estimated EMI',money(emi)]]}/>
        <h2>Supporting documents</h2>
        <p>Use fictional documents only. Keep personal records and IDs private. Choose one PDF, JPEG or PNG per item, up to 3 MB each.</p>
        {documents.map(([k,label])=><label className="ln-upload" key={k}>{label}
          <input required={!files[k]} type="file" name={k} accept="image/jpeg,image/png,application/pdf" onChange={e=>setFiles(f=>({...f,[k]:e.target.files[0]}))}/>
          {files[k] && <small>Selected · {files[k].name}</small>}</label>)}
        <Clauses terms={c} expanded/>
        <label className="ln-check"><input required type="checkbox"/>I am authorized to apply. I accept the terms and consent to review of my profile and fictional documents.</label>
        <p>We’ll email a code to {profile.email}. Confirm it to submit your application for review.</p>
      </>}
    </Enter>
    <Notice error={task.error} busy={task.busy}/>
    <div className="ln-actions">
      <button type="button" className="ln-outline" disabled={task.busy} onClick={()=>{task.clear();step===2?go(1):back();}}>Back</button>
      <button type="submit" className="ln-primary" disabled={task.busy}>{step===1?'Review documents':'Send application code'} <ArrowRight size={16}/></button>
    </div>
  </form>;
}

export default function Apply({guest=false}){
  const cat=useData('/loans/catalog');
  const navigate=useNavigate();
  const [step,setStep]=useState(0);
  const [owner,setOwner]=useState(null);
  const [failed,setFailed]=useState(false);
  const [expired,setExpired]=useState(false);
  const go=value=>{setStep(value);window.scrollTo({top:0});};
  const reset=()=>{setOwner(null);go(0);};
  // Verification credentials stay in memory only and are discarded on expiry.
  const duration=step===3?15:20;
  useEffect(()=>{
    if(!guest||!owner)return;
    const timer=setTimeout(()=>{setExpired(true);reset();},duration*60000);
    return ()=>clearTimeout(timer);
  },[guest,owner,duration]);
  return <div className={'ln ln-stack'+(guest?' ln-public ln-apply':'')+([0,3,4].includes(step)?' ln-entry':'')}>
    <Link className="ln-link" to={guest?'/loans':'/dashboard/loans'}><ArrowLeft size={16}/>{guest?'Loan planner':'My loans'}</Link>
    {guest ? <LoanHeading>Apply for a loan</LoanHeading> : <h1>Apply for a loan</h1>}
    {step<4&&<ol className="ln-steps">{['Account','Loan details','Documents','Email code'].map((name,i)=>
      <li key={name} aria-current={i===step?'step':undefined} className={i<=step?'ln-on':''}>{i<step?<CircleCheck size={16}/>:i+1} <span>{name}</span></li>)}</ol>}
    {expired&&<p role="status">Your session expired. Please verify your account again.</p>}
    <Notice error={cat.error} busy={!cat.value}/>
    {cat.value && !cat.value.enabled && <p>Applications are paused.</p>}
    {cat.value?.enabled && step===0 && <AccountStep guest={guest} verified={data=>{setExpired(false);setOwner(data);go(1);}}/>}
    {owner && (step===1||step===2) &&
      <Details catalog={cat.value} owner={owner} step={step} go={go} back={reset} submitted={result=>{
        if(!guest)return navigate('/dashboard/loans',{replace:true,state:{id:result.id,delivery:result.delivered}});
        setOwner({pass:owner.pass});setFailed(result.delivered===false);go(3);
      }}/>}
    {owner && step===3 && <CodeForm title="Confirm your application" failed={failed}
      description="Enter the new code from your registered email to send this application for review."
      confirm={async code=>{await post('/loans/access/confirm',{code},owner.pass);setOwner(null);go(4);}}
      resend={()=>post('/loans/access/resend',{},owner.pass)}/>}
    {step===4&&<section className="ln-panel ln-stack" role="status">
      <h2 className="ln-verified"><CircleCheck size={20}/>Application submitted successfully.</h2>
      <p>We’ll send the review decision to your registered email.</p>
      <Link to="/loans" className="ln-link">Return to loan planner</Link>
    </section>}
  </div>;
}
