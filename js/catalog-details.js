const detailOverlay = document.getElementById("detailOverlay");
let detailNode = "";
function syncDetailButtons() {
  const inList = rfqList.some((x) => x.node === detailNode);
  document.getElementById("dList").textContent = inList ? "✓ In RFQ list" : "+ RFQ list";
  document.getElementById("dList").classList.toggle("in-list", inList);
  document.getElementById("dCmp").checked = compareSet.has(detailNode);
}
function openDetails(node) {
  detailNode = node;
  document.getElementById("detailBody").innerHTML = nodeDetailsHTML(findNode(node));
  syncDetailButtons();
  detailOverlay.classList.add("open");
}
const closeDetails = () => detailOverlay.classList.remove("open");
document.getElementById("dClose").onclick = closeDetails;
detailOverlay.addEventListener("click", (e) => {
  if (e.target === detailOverlay) closeDetails();
});
document.getElementById("dRfq").onclick = () => {
  closeDetails();
  openRFQ([{ node: detailNode }]);
};
document.getElementById("dSample").onclick = () => {
  closeDetails();
  openRequest("sample", detailNode);
};
document.getElementById("dAudit").onclick = () => {
  closeDetails();
  openRequest("audit", detailNode);
};
document.getElementById("dForecast").onclick = () => {
  closeDetails();
  openRequest("forecast", detailNode);
};
document.getElementById("sourcingBtn").onclick = () => openRequest("sourcing");
document.getElementById("dList").onclick = () => {
  if (guestToLogin()) return;
  rfqList = rfqList.some((x) => x.node === detailNode)
    ? rfqList.filter((x) => x.node !== detailNode)
    : [...rfqList, { node: detailNode }];
  saveList();
  renderProducts();
  renderTray();
  syncDetailButtons();
};
document.getElementById("dCmp").onchange = (e) => {
  if (guestToLogin()) return;
  if (e.target.checked && compareSet.size >= 3) {
    e.target.checked = false;
    alert("You can compare up to 3 nodes.");
    return;
  }
  e.target.checked ? compareSet.add(detailNode) : compareSet.delete(detailNode);
  renderProducts();
  renderTray();
};
