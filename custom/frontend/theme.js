(function(){
  document.documentElement.dataset.theme="dark";
  try{localStorage.setItem("theme","dark");}catch(e){}
  const id="pending-ui-force-dark";
  if(!document.getElementById(id)){
    const s=document.createElement("style");
    s.id=id;
    s.textContent="body,html{background:#0b1120!important;color:#e2e8f0!important}.panel-card,.card,.modal-content,header,aside,nav{background:#111827!important;color:#e2e8f0!important;border-color:#1f2937!important}input,select,textarea{background:#0f172a!important;color:#f8fafc!important;border-color:#334155!important}label,p,h1,h2,h3,h4,span{color:#e2e8f0}";
    document.head.appendChild(s);
  }
})();
