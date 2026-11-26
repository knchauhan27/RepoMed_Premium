-- 380 editable demo items (15 MCQ + 5 short answer per each of 19 subjects).
-- The starter bank checks recognition/recall of curriculum areas for integration testing;
-- it is not a clinically validated or formal examination question bank.
do $$
declare
  catalog record; t text; i int; chosen text[]; opts text[]; key_index int; concepts jsonb;
  pool text[]; all_catalog jsonb[] := array[
    to_jsonb(array['Upper limb','Lower limb','Thorax','Abdomen','Pelvis','Head and neck','Neuroanatomy','Embryology','Histology','Brachial plexus','Cranial nerves','Peritoneum','Heart','Lung','Joints']),
    to_jsonb(array['General physiology','Blood','Cardiovascular system','Respiratory system','Renal physiology','Gastrointestinal physiology','Endocrinology','Reproductive physiology','Neurophysiology','Muscle physiology','Acid-base balance','Thermoregulation','Membrane transport','Exercise physiology','Hematology']),
    to_jsonb(array['Carbohydrate metabolism','Protein metabolism','Lipid metabolism','Vitamins','Enzymes','Molecular biology','Genetics','Clinical biochemistry','Nutrition','Electrolytes','Heme metabolism','Liver function tests','Hormones','Immunochemistry','Minerals']),
    to_jsonb(array['Cell injury','Inflammation','Neoplasia','Hematology','General pathology','Systemic pathology','Immunopathology','Hemodynamic disorders','Thrombosis','Wound healing','Infectious pathology','Renal pathology','Liver pathology','Lung pathology','Tumor pathology']),
    to_jsonb(array['General pharmacology','Autonomic nervous system','Cardiovascular drugs','Antimicrobials','CNS drugs','Endocrine drugs','Chemotherapy','Adverse drug reactions','Pharmacokinetics','Pharmacodynamics','Analgesics','Diuretics','Anticoagulants','Drug interactions','Toxicology']),
    to_jsonb(array['Bacteriology','Virology','Mycology','Parasitology','Immunology','Sterilization','Infection control','Diagnostic microbiology','Culture methods','Antimicrobial resistance','Vaccines','Mycobacteria','Enteric pathogens','Fungal infections','Hospital infections']),
    to_jsonb(array['Epidemiology','Biostatistics','Screening','National health programmes','Demography','Nutrition','Environmental health','Preventive medicine','Health education','Maternal health','Child health','Occupational health','Water sanitation','Outbreak investigation','Primary health care']),
    to_jsonb(array['Forensic identification','Injuries','Death and postmortem changes','Toxicology','Medical jurisprudence','Sexual offences','Medico-legal documentation','Thanatology','Age estimation','Autopsy','Forensic serology','Poisoning','Consent','Medical negligence','Inquest']),
    to_jsonb(array['Anatomy of eye','Optics and refraction','Cataract','Glaucoma','Uvea','Retina','Cornea','Neuro-ophthalmology','Ocular trauma','Conjunctiva','Lens','Visual fields','Squint','Ocular pharmacology','Eyelids']),
    to_jsonb(array['Ear anatomy','Hearing physiology','Audiology','Otitis media','Nose and paranasal sinuses','Larynx','Pharynx','Head and neck conditions','Hearing loss','Vertigo','Tympanoplasty','Epistaxis','Voice disorders','Tonsillitis','Airway obstruction']),
    to_jsonb(array['Cardiology','Neurology','Respiratory medicine','Gastroenterology','Nephrology','Endocrinology','Hematology','Infectious diseases','Rheumatology','Dermatology','Clinical examination','Electrolytes','Emergency medicine','Oncology','Geriatric medicine']),
    to_jsonb(array['General principles','Wounds and healing','Shock','Trauma','Gastrointestinal surgery','Hepatobiliary surgery','Breast','Thyroid','Vascular surgery','Hernia','Acute abdomen','Surgical infections','Burns','Urology','Transplantation']),
    to_jsonb(array['Normal pregnancy','Obstetric complications','Labor','Puerperium','High-risk pregnancy','Gynecological disorders','Infertility','Contraception','Gynecological malignancies','Antenatal care','Fetal monitoring','Hypertensive disorders','Menstrual disorders','Reproductive endocrinology','Family planning']),
    to_jsonb(array['Neonatology','Growth and development','Nutrition','Vaccination','Pediatric infections','Respiratory disorders','Congenital disorders','Pediatric emergencies','Developmental milestones','Neonatal jaundice','Fluid therapy','Childhood anemia','Pediatric cardiology','Adolescent health','Newborn resuscitation']),
    to_jsonb(array['Fractures','Dislocations','Bone tumors','Bone infections','Joint disorders','Spine','Pediatric orthopedics','Nerve injuries','Fracture healing','Amputations','Gait disorders','Osteoporosis','Sports injuries','Skeletal deformity','Arthroplasty']),
    to_jsonb(array['General anesthesia','Local anesthesia','Airway management','Monitoring','Anesthetic drugs','Regional anesthesia','CPR','Perioperative care','Spinal anesthesia','Pain management','Ventilation','Fluid therapy','Recovery care','Resuscitation','Anesthesia machine']),
    to_jsonb(array['Mood disorders','Schizophrenia','Anxiety disorders','Substance use','Personality disorders','Psychopharmacology','Mental status examination','Psychiatric emergencies','Delirium','Dementia','Sleep disorders','Psychotherapy','Child psychiatry','Suicide risk','Somatoform disorders']),
    to_jsonb(array['Skin anatomy','Papulosquamous disorders','Vesiculobullous disorders','Infections','Leprosy','STIs','Hair and nail disorders','Cutaneous malignancies','Eczema','Psoriasis','Acne','Pigmentary disorders','Drug eruptions','Urticaria','Fungal skin disease']),
    to_jsonb(array['X-ray interpretation','CT','MRI','Ultrasound','Contrast agents','Radiation physics','Chest imaging','Abdominal imaging','Neuroimaging','Mammography','Nuclear medicine','Musculoskeletal imaging','Fluoroscopy','Radiation protection','Interventional radiology'])
  ];
begin
  delete from public.arena_questions where is_demo=true;
  select array_agg(distinct item) into pool from unnest(all_catalog) c(arr) cross join lateral jsonb_array_elements_text(c.arr) u(item);
  for catalog in select name, id from public.arena_subjects order by id loop
    select array_agg(value order by ordinality) into chosen from jsonb_array_elements_text(all_catalog[catalog.id]) with ordinality;
    for i in 1..15 loop
      t:=chosen[i];
      select array[t] || array(select x from unnest(pool) x where x<>t and x not in (select unnest(chosen)) order by random() limit 3) into opts;
      select array_agg(x order by random()) into opts from unnest(opts) x;
      key_index:=array_position(opts,t);
      insert into public.arena_questions(subject_id,topic,question_text,question_type,difficulty,options,answer_key,explanation,time_limit,is_demo)
      values(catalog.id,t,format('Which is a core curriculum area in %s?',catalog.name),'mcq',case when i%3=0 then 'Hard' when i%3=1 then 'Easy' else 'Medium' end,to_jsonb(opts),to_jsonb(key_index),format('%s is a recognized curriculum area in %s.',t,catalog.name),20,true);
    end loop;
    for i in 0..4 loop
      concepts:=jsonb_build_array(
        jsonb_build_object('canonical',chosen[i*3+1],'accepted',jsonb_build_array(lower(chosen[i*3+1])),'marks',1),
        jsonb_build_object('canonical',chosen[i*3+2],'accepted',jsonb_build_array(lower(chosen[i*3+2])),'marks',1),
        jsonb_build_object('canonical',chosen[i*3+3],'accepted',jsonb_build_array(lower(chosen[i*3+3])),'marks',1));
      insert into public.arena_questions(subject_id,topic,question_text,question_type,difficulty,options,answer_key,explanation,time_limit,is_demo)
      values(catalog.id,chosen[i*3+1],format('Name three core curriculum areas in %s.',catalog.name),'short_answer','Medium','[]',concepts,format('Examples include %s, %s, and %s.',chosen[i*3+1],chosen[i*3+2],chosen[i*3+3]),30,true);
    end loop;
  end loop;
end $$;
