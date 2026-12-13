import{n as e,o as t,t as n}from"./jsx-runtime-BMsyJmCf.js";import{t as r}from"./download-DZG1-GEG.js";import{A as i,F as a,N as o,P as s,d as c,f as l,n as u,o as d}from"./index-D1fwL9jt.js";var f=t(e(),1),p=n();function m(){let[e,t]=(0,f.useState)([]),[n,m]=(0,f.useState)(!0),h=l();(0,f.useEffect)(()=>{g()},[]);let g=async()=>{try{m(!0);let e=await d.getMyCertificates();t(e.certificates||[])}catch{h.error(`Failed to load certificates.`)}finally{m(!1)}},_=e=>{let t=window.open(``,`_blank`);t.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Certificate - ${e.event_title}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;700;800&display=swap');
            body {
              font-family: 'Plus Jakarta Sans', sans-serif;
              margin: 0;
              padding: 40px;
              background-color: #0B0B0C;
              color: #F5F5F5;
              display: flex;
              align-items: center;
              justify-content: center;
              min-height: 90vh;
            }
            .cert-box {
              border: 4px solid #FF6A00;
              padding: 50px;
              max-width: 800px;
              width: 100%;
              text-align: center;
              border-radius: 16px;
              background: #141414;
              box-shadow: 0 0 50px rgba(255,106,0,0.15);
              position: relative;
            }
            .title {
              font-size: 32px;
              font-weight: 800;
              letter-spacing: 2px;
              color: #FF6A00;
              text-transform: uppercase;
              margin-bottom: 8px;
            }
            .sub {
              font-size: 14px;
              color: #A3A3A3;
              letter-spacing: 1.5px;
              text-transform: uppercase;
              margin-bottom: 30px;
            }
            .recipient {
              font-size: 36px;
              font-weight: 700;
              color: #FFFFFF;
              border-bottom: 2px solid #2B2B2B;
              display: inline-block;
              padding-bottom: 8px;
              margin-bottom: 20px;
            }
            .body-text {
              font-size: 16px;
              color: #A3A3A3;
              line-height: 1.6;
              max-width: 600px;
              margin: 0 auto 30px;
            }
            .event-name {
              color: #FF8A30;
              font-weight: 600;
            }
            .code {
              font-family: monospace;
              font-size: 14px;
              color: #71717A;
              margin-top: 40px;
            }
          </style>
        </head>
        <body>
          <div class="cert-box">
            <div class="title">Certificate of Participation</div>
            <div class="sub">E Labs · KIIT University, Bhubaneswar</div>
            <p>This is proudly presented to</p>
            <div class="recipient">${e.recipient_name}</div>
            <div class="body-text">
              for active participation and successful completion of <br />
              <span class="event-name">${e.event_title}</span>
            </div>
            <div class="code">Verification ID: ${e.verification_code} · Issue Date: ${new Date(e.issue_date).toLocaleDateString()}</div>
          </div>
          <script>
            window.onload = () => { window.print(); }
          <\/script>
        </body>
      </html>
    `),t.document.close()};return(0,p.jsx)(`div`,{className:`min-h-[calc(100vh-5rem)] w-full bg-[#0B0B0C] bg-repeat py-12`,style:{backgroundImage:`linear-gradient(rgba(11, 11, 12, 0.72), rgba(11, 11, 12, 0.82)), url(${u})`,backgroundSize:`360px auto`},children:(0,p.jsxs)(`div`,{className:`max-w-6xl mx-auto px-4 sm:px-6 lg:px-8`,children:[(0,p.jsxs)(`div`,{className:`mb-8`,children:[(0,p.jsxs)(`h1`,{className:`text-3xl font-extrabold text-[#F5F5F5] tracking-tight flex items-center gap-3`,children:[(0,p.jsx)(a,{className:`w-8 h-8 text-[#FF6A00]`}),`My Certificates`]}),(0,p.jsx)(`p`,{className:`text-[#A3A3A3] mt-2`,children:`Verified digital credentials and certificates issued for your participation in E Labs events.`})]}),n?(0,p.jsxs)(`div`,{className:`grid grid-cols-1 md:grid-cols-2 gap-6`,children:[(0,p.jsx)(c,{className:`h-64 rounded-xl bg-[#141414]`}),(0,p.jsx)(c,{className:`h-64 rounded-xl bg-[#141414]`})]}):e.length===0?(0,p.jsxs)(`div`,{className:`bg-[#121212] border border-[#2B2B2B] rounded-2xl p-12 text-center`,children:[(0,p.jsx)(a,{className:`w-16 h-16 text-[#FF6A00]/40 mx-auto mb-4`}),(0,p.jsx)(`h3`,{className:`text-xl font-bold text-[#F5F5F5]`,children:`No Certificates Yet`}),(0,p.jsx)(`p`,{className:`text-[#A3A3A3] max-w-md mx-auto mt-2`,children:`Certificates are issued by organizers after you attend and check-in to E Labs events.`})]}):(0,p.jsx)(`div`,{className:`grid grid-cols-1 md:grid-cols-2 gap-6`,children:e.map(e=>(0,p.jsxs)(`div`,{className:`bg-[#141414] border border-[#2B2B2B] hover:border-[#FF6A00]/50 rounded-2xl p-6 transition-all duration-300 relative group overflow-hidden shadow-lg shadow-black/40`,children:[(0,p.jsxs)(`div`,{className:`flex items-start justify-between mb-4`,children:[(0,p.jsx)(`span`,{className:`px-3 py-1 text-xs font-semibold rounded-full bg-[#FF6A00]/10 text-[#FF6A00] border border-[#FF6A00]/20 uppercase`,children:e.category||`Event Certificate`}),(0,p.jsxs)(`span`,{className:`flex items-center gap-1.5 text-xs text-emerald-400 font-medium bg-emerald-950/40 px-2.5 py-1 rounded-full border border-emerald-800/40`,children:[(0,p.jsx)(o,{className:`w-3.5 h-3.5`}),`Verified`]})]}),(0,p.jsx)(`h3`,{className:`text-xl font-bold text-[#F5F5F5] group-hover:text-[#FF6A00] transition-colors mb-2`,children:e.event_title}),(0,p.jsxs)(`div`,{className:`space-y-1.5 text-sm text-[#A3A3A3] mb-6`,children:[(0,p.jsxs)(`div`,{className:`flex items-center gap-2`,children:[(0,p.jsx)(s,{className:`w-4 h-4 text-[#FF8A30]`}),(0,p.jsxs)(`span`,{children:[`Issued: `,new Date(e.issue_date).toLocaleDateString()]})]}),(0,p.jsxs)(`div`,{className:`text-xs font-mono text-[#71717A] bg-[#0B0B0C] px-2.5 py-1.5 rounded-lg border border-[#2B2B2B] inline-block mt-2`,children:[`ID: `,e.verification_code]})]}),(0,p.jsxs)(`div`,{className:`flex items-center gap-3 pt-4 border-t border-[#2B2B2B]`,children:[(0,p.jsxs)(`button`,{onClick:()=>_(e),className:`flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#FF6A00] hover:bg-[#FF8A30] text-black font-semibold rounded-xl text-sm transition-all shadow-md shadow-orange-950/20 cursor-pointer`,children:[(0,p.jsx)(r,{className:`w-4 h-4`}),`Download / Print`]}),(0,p.jsx)(`a`,{href:`/verify/${e.verification_code}`,target:`_blank`,rel:`noreferrer`,className:`p-2.5 bg-[#181818] hover:bg-[#202020] text-[#A3A3A3] hover:text-[#F5F5F5] rounded-xl border border-[#2B2B2B] transition-all`,title:`Public Verification Link`,children:(0,p.jsx)(i,{className:`w-4 h-4`})})]})]},e.id))})]})})}export{m as default};