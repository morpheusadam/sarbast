document.querySelectorAll("[data-print]").forEach(function(b){b.hidden=false;b.onclick=function(){print()}});
document.querySelectorAll("[data-copy]").forEach(function(b){b.hidden=false;b.onclick=function(){navigator.clipboard.writeText(location.href).then(function(){b.textContent="✓"})}});
document.querySelectorAll("input[type=file]").forEach(function(i){i.onchange=function(){
var f=i.files[0];if(!f||f.size<1500000||!window.createImageBitmap)return;
createImageBitmap(f).then(function(m){var k=Math.min(1,1600/Math.max(m.width,m.height)),c=document.createElement("canvas");
c.width=m.width*k;c.height=m.height*k;c.getContext("2d").drawImage(m,0,0,c.width,c.height);
c.toBlob(function(b){if(!b)return;var d=new DataTransfer();d.items.add(new File([b],"slip.jpg",{type:"image/jpeg"}));i.files=d.files},"image/jpeg",0.8)})}});
