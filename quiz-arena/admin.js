const db=window.supabaseClient;
let subjects=[],items=[];
const $=s=>document.querySelector(s);
const msg=x=>$('#message').textContent=x;
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

async function call(action,payload={}){
  const {data,error}=await db.rpc('arena_admin_questions',{p_action:action,p_payload:payload});
  if(error)throw error;
  return data;
}

async function init(){
  const {data,error}=await db.rpc('arena_subject_list');
  if(error)throw error;
  subjects=data;
  for(const s of subjects){
    $('#filter').insertAdjacentHTML('beforeend',`<option value="${s.id}">${esc(s.name)}</option>`);
    $('#subject_id').insertAdjacentHTML('beforeend',`<option value="${s.id}">${esc(s.name)}</option>`);
  }
  $('#filter').onchange=load;
  $('#search').oninput=()=>{clearTimeout(window.searchTimer);window.searchTimer=setTimeout(load,250)};
  $('#new').onclick=()=>edit();
  $('#export').onclick=exportQuestions;
  $('#import').onchange=importQuestions;
  $('#question-form').onsubmit=save;
  await load();
}

async function load(){
  try{
    items=await call('list',{subject_id:$('#filter').value||undefined,search:$('#search').value||undefined});
    $('#questions').innerHTML=items.map(q=>`<div class="rank-row"><span><b>${esc(q.question_text)}</b><br><span class="muted">${esc(subjects.find(s=>s.id===q.subject_id)?.name)} · ${esc(q.question_type)} · ${esc(q.difficulty)} · ${q.is_active?'Active':'Inactive'}</span></span><span class="row"><button class="secondary" onclick="edit('${q.id}')">Edit</button><button class="danger" onclick="removeQuestion('${q.id}')">Delete</button></span></div>`).join('')||'<p>No questions found.</p>';
  }catch(e){msg(e.message)}
}

function edit(id){
  const q=items.find(x=>x.id===id);
  $('#question-form').reset();
  $('#id').value=q?.id||'';
  $('#editor-title').textContent=q?'Edit question':'New question';
  if(q){
    $('#subject_id').value=q.subject_id;$('#topic').value=q.topic;$('#question_text').value=q.question_text;
    $('#question_type').value=q.question_type;$('#difficulty').value=q.difficulty;$('#options').value=(q.options||[]).join('\n');
    $('#answer_key').value=JSON.stringify(q.answer_key,null,2);$('#explanation').value=q.explanation;$('#active').checked=q.is_active;
  }
  $('#form-error').textContent='';
  $('#editor').showModal();
}

async function save(e){
  e.preventDefault();
  try{
    const type=$('#question_type').value;
    const options=type==='mcq'?$('#options').value.split('\n').map(x=>x.trim()).filter(Boolean):[];
    const answer=JSON.parse($('#answer_key').value);
    const payload={id:$('#id').value||undefined,subject_id:Number($('#subject_id').value),topic:$('#topic').value,question_text:$('#question_text').value,question_type:type,difficulty:$('#difficulty').value,options,answer_key:answer,explanation:$('#explanation').value,time_limit:type==='mcq'?20:30,is_demo:false,is_active:$('#active').checked};
    await call($('#id').value?'update':'create',payload);
    $('#editor').close();await load();msg('Question saved.');
  }catch(e){$('#form-error').textContent=e.message}
}

async function removeQuestion(id){
  if(!confirm('Delete this question?'))return;
  try{await call('delete',{id});await load();msg('Question deleted.')}catch(e){msg(e.message)}
}

function exportQuestions(){
  const blob=new Blob([JSON.stringify(items,null,2)],{type:'application/json'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='repomed-arena-questions.json';a.click();URL.revokeObjectURL(a.href);
}

function parseCSV(text){
  const rows=[];let row=[],cell='',quoted=false;
  text=text.replace(/^\uFEFF/,'');
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quoted){
      if(ch==='"'&&text[i+1]==='"'){cell+='"';i++}
      else if(ch==='"')quoted=false;
      else cell+=ch;
    }else if(ch==='"'){quoted=true}
    else if(ch===','){row.push(cell);cell=''}
    else if(ch==='\n'||ch==='\r'){
      if(ch==='\r'&&text[i+1]==='\n')i++;
      row.push(cell);cell='';
      if(row.some(value=>value.trim()!==''))rows.push(row);
      row=[];
    }else cell+=ch;
  }
  if(quoted)throw Error('CSV has an unclosed quoted cell.');
  if(cell!==''||row.length){row.push(cell);if(row.some(value=>value.trim()!==''))rows.push(row)}
  if(rows.length<2)throw Error('CSV must include a header row and at least one question.');
  const headers=rows.shift().map(h=>h.trim().toLowerCase());
  if(new Set(headers).size!==headers.length)throw Error('CSV has duplicate column names.');
  return rows.map((values,index)=>({line:index+2,row:Object.fromEntries(headers.map((h,i)=>[h,(values[i]??'').trim()]))}));
}

function csvQuestion(row){
  const r=row.row,required=['subject','topic','question_type','difficulty','question','explanation'];
  for(const key of required)if(!r[key])throw Error(`Row ${row.line}: ${key} is required.`);
  const subject=subjects.find(s=>s.name.toLowerCase()===r.subject.toLowerCase());
  if(!subject)throw Error(`Row ${row.line}: subject “${r.subject}” does not exactly match a RepoMed subject name.`);
  const type=r.question_type.toLowerCase().replace(/[ -]/g,'_');
  if(type!=='mcq'&&type!=='short_answer')throw Error(`Row ${row.line}: question_type must be mcq or short_answer.`);
  const difficulty=r.difficulty.toLowerCase();
  const normalizedDifficulty=difficulty.charAt(0).toUpperCase()+difficulty.slice(1);
  if(!['Easy','Medium','Hard'].includes(normalizedDifficulty))throw Error(`Row ${row.line}: difficulty must be Easy, Medium, or Hard.`);
  let options=[],answer_key,time_limit=type==='mcq'?20:30;
  if(type==='mcq'){
    options=['option_a','option_b','option_c','option_d'].map(key=>r[key]||'');
    if(options.some(option=>!option))throw Error(`Row ${row.line}: MCQs need option_a, option_b, option_c, and option_d.`);
    const answer=(r.correct_option||'').trim().toUpperCase();
    const index={A:1,B:2,C:3,D:4}[answer]||Number(answer);
    if(!Number.isInteger(index)||index<1||index>4)throw Error(`Row ${row.line}: correct_option must be A, B, C, D, or 1–4.`);
    answer_key=index;
  }else{
    if(!r.answer_key_json)throw Error(`Row ${row.line}: short answers need answer_key_json.`);
    try{answer_key=JSON.parse(r.answer_key_json)}catch{throw Error(`Row ${row.line}: answer_key_json is not valid JSON.`)}
    if(!Array.isArray(answer_key)||answer_key.length===0)throw Error(`Row ${row.line}: answer_key_json must be a non-empty JSON array.`);
  }
  if(r.time_limit_seconds){time_limit=Number(r.time_limit_seconds);if(![20,30].includes(time_limit))throw Error(`Row ${row.line}: time_limit_seconds must be 20 or 30.`)}
  let is_active=true;
  if(r.is_active){const value=r.is_active.toLowerCase();if(['false','no','0'].includes(value))is_active=false;else if(!['true','yes','1'].includes(value))throw Error(`Row ${row.line}: is_active must be true/false, yes/no, or 1/0.`)}
  return {subject_id:subject.id,topic:r.topic,question_text:r.question,question_type:type,difficulty:normalizedDifficulty,options,answer_key,explanation:r.explanation,time_limit,is_active,is_demo:false};
}

async function importQuestions(e){
  const file=e.target.files[0];
  if(!file)return;
  try{
    const text=await file.text();
    if(file.name.toLowerCase().endsWith('.csv')){
      const questions=parseCSV(text).map(csvQuestion);
      let imported=0;
      for(let i=0;i<questions.length;i++){
        try{await call('create',questions[i]);imported++}
        catch(err){throw Error(`Stopped on CSV data row ${i+2}; ${imported} question(s) were imported before the error: ${err.message}`)}
      }
      await load();msg(`${imported} questions imported from CSV.`);
    }else{
      const data=JSON.parse(text);
      if(!Array.isArray(data))throw Error('JSON import must contain an array of question objects.');
      for(const q of data)await call(q.id?'update':'create',{...q,is_demo:false});
      await load();msg(`${data.length} question records imported from JSON.`);
    }
  }catch(err){msg(err.message)}finally{e.target.value=''}
}

window.edit=edit;window.removeQuestion=removeQuestion;init().catch(e=>msg(e.message));
