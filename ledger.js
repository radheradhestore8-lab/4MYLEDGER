// ------------------------ GLOBAL ------------------------
let ledger = {};
let currentCustomer = null;
let ledgerVersion = 0;
let ledgerSaveInProgress = false;
let ledgerPollingInProgress = false;

// ------------------------ ELEMENTS ------------------------
const logoutBtn = document.getElementById('logoutBtn');
const ticker = document.getElementById('ticker');
const searchBar = document.getElementById('searchBar');
const customerList = document.getElementById('customerList');
const newCustomer = document.getElementById('newCustomer');
const newPhone = document.getElementById('newPhone');
const addCustomerBtn = document.getElementById('addCustomerBtn');
const whatsappReminderBtn = document.getElementById('whatsappReminderBtn');
const generatePDFBtn = document.getElementById('generatePDFBtn');
const amountInput = document.getElementById('amountInput');
const dateInput = document.getElementById('dateInput');
const creditBtn = document.getElementById('creditBtn');
const debitBtn = document.getElementById('debitBtn');
const customerTitle = document.getElementById('customerTitle');
const transactionTable = document.querySelector('#transactionTable tbody');
const deleteCustomerBtn = document.getElementById('deleteCustomerBtn');
const phoneList = document.getElementById('phoneList');
const newPhoneInput = document.getElementById('newPhoneInput');
const addPhoneBtn = document.getElementById('addPhoneBtn');
const pendingDaysInput = document.getElementById('pendingDays');
const filterPendingBtn = document.getElementById('filterPendingBtn');
const openBinBtn = document.getElementById('openBinBtn');

// ------------------------ INIT / AUTH ------------------------
window.onload = async () => {
  const { data: { session }, error } = await window.supabaseClient.auth.getSession();
  if (error || !session) {
    window.location.href = "index.html";
    return;
  }
  await loadLedgerFromCloud();
  // Refresh other-device changes without changing the page design.
  window.setInterval(checkForRemoteLedgerChanges, 15000);
  window.addEventListener('focus', checkForRemoteLedgerChanges);
};

logoutBtn.onclick = async () => {
  await window.supabaseClient.auth.signOut();
  window.location.href = "index.html";
};

// ------------------------ SUPABASE STORAGE ------------------------
async function loadLedgerFromCloud() {
  const { data, error } = await window.supabaseClient.rpc('get_ledger_snapshot');
  if (error) throw error;
  if (!data || !data.ledger) throw new Error('Supabase returned an empty ledger snapshot.');
  ledger = data.ledger;
  ledgerVersion = Number(data.version || 0);
  if (!ledger.__BIN__) ledger.__BIN__ = { customers: [], transactions: [] };
  renderCustomers();
  updateTicker();
  if (currentCustomer && ledger[currentCustomer]) {
    customerTitle.textContent = currentCustomer;
    renderTransactions();
    updatePhoneList(ledger[currentCustomer]);
  } else {
    currentCustomer = null;
    customerTitle.textContent = '';
    transactionTable.innerHTML = '';
    phoneList.innerHTML = '';
    if (typeof summaryDiv !== 'undefined') summaryDiv.innerHTML = '';
  }
  return ledger;
}

async function saveLedgerToCloud() {
  if (ledgerSaveInProgress) throw new Error('A ledger save is already in progress. Please wait.');
  ledgerSaveInProgress = true;
  try {
    const { data, error } = await window.supabaseClient.rpc('save_ledger_snapshot', {
      p_ledger: ledger,
      p_expected_version: ledgerVersion
    });
    if (error) {
      if (String(error.message || '').includes('LEDGER_VERSION_CONFLICT')) {
        await loadLedgerFromCloud();
        alert('Your ledger was updated on another device. The latest data has been reloaded. Please check your change and try again.');
        return false;
      }
      throw error;
    }
    ledgerVersion = Number(data);
    return true;
  } catch (err) {
    console.error('Supabase save failed:', err);
    alert('Could not save to Supabase. Your change may not have been saved. Please check your internet connection and try again.');
    throw err;
  } finally {
    ledgerSaveInProgress = false;
  }
}

async function checkForRemoteLedgerChanges() {
  if (ledgerPollingInProgress || ledgerSaveInProgress || !navigator.onLine) return;
  ledgerPollingInProgress = true;
  try {
    const { data, error } = await window.supabaseClient.rpc('get_ledger_snapshot');
    if (error) throw error;
    const remoteVersion = Number(data?.version || 0);
    if (remoteVersion !== ledgerVersion && data?.ledger) {
      const selected = currentCustomer;
      ledger = data.ledger;
      ledgerVersion = remoteVersion;
      if (!ledger.__BIN__) ledger.__BIN__ = { customers: [], transactions: [] };
      currentCustomer = selected && ledger[selected] ? selected : null;
      renderCustomers();
      updateTicker();
      if (currentCustomer) {
        customerTitle.textContent = currentCustomer;
        renderTransactions();
        updatePhoneList(ledger[currentCustomer]);
      } else {
        customerTitle.textContent = '';
        transactionTable.innerHTML = '';
        phoneList.innerHTML = '';
        if (typeof summaryDiv !== 'undefined') summaryDiv.innerHTML = '';
      }
    }
  } catch (err) {
    console.error('Cross-device refresh failed:', err);
  } finally {
    ledgerPollingInProgress = false;
  }
}

// ------------------------ CUSTOMER ------------------------
addCustomerBtn.onclick = async () => {
  const name = newCustomer.value.trim();
  if (!name) return alert("Enter customer name");
  if (ledger[name]) return alert("Customer exists");
  ledger[name] = { phones: newPhone.value.trim() ? [newPhone.value.trim()] : [], transactions: [] };
  const saved = await saveLedgerToCloud();
  if (saved === false) return;
  newCustomer.value = '';
  newPhone.value = '';
  renderCustomers();
};

function getPendingDays(transactions) {
  if (!transactions.length) return 0;
  const last = new Date(transactions[transactions.length - 1].date);
  return Math.floor((new Date() - last) / (1000 * 60 * 60 * 24));
}

function renderCustomers() {
  customerList.innerHTML = '';
  const q = searchBar.value.toLowerCase();
  Object.keys(ledger).sort().forEach(name => {
    if (name === "__BIN__" || !name.toLowerCase().includes(q)) return;
    const li = document.createElement('li');
    const pending = getPendingDays(ledger[name].transactions || []);
    li.innerHTML = pending > 30 ? `${name} 🔴` : name;
    li.style.fontWeight = 'bold';
    if (pending > 30) {
      li.style.background = 'red';
      li.style.color = 'white';
    }
    li.onclick = () => {
      currentCustomer = name;
      customerTitle.textContent = name;
      renderTransactions();
      updatePhoneList(ledger[name]);
    };
    customerList.appendChild(li);
  });
}
searchBar.oninput = renderCustomers;

// ------------------------ PHONE ------------------------
function updatePhoneList(customer) {
  phoneList.innerHTML = '';
  (customer.phones || []).forEach((p, i) => {
    const li = document.createElement('li');
    li.textContent = p;
    const del = document.createElement('button');
    del.textContent = '❌';
    del.onclick = async () => {
      customer.phones.splice(i, 1);
      const saved = await saveLedgerToCloud();
      if (saved !== false) updatePhoneList(customer);
    };
    li.appendChild(del);
    phoneList.appendChild(li);
  });
}
addPhoneBtn.onclick = async () => {
  if (!currentCustomer) return alert("Select customer");
  const phone = newPhoneInput.value.trim();
  if (!phone) return alert("Enter phone");
  ledger[currentCustomer].phones.push(phone);
  const saved = await saveLedgerToCloud();
  if (saved === false) return;
  newPhoneInput.value = '';
  updatePhoneList(ledger[currentCustomer]);
};

// ------------------------ TRANSACTIONS ------------------------
creditBtn.onclick = () => addTransaction("Credit");
debitBtn.onclick = () => addTransaction("Debit");

async function addTransaction(type) {
  if (!currentCustomer) return alert("Select customer");
  const amount = +amountInput.value;
  if (!amount || amount < 0) return alert("Invalid amount");
  ledger[currentCustomer].transactions.push({
    date: dateInput.value || new Date().toISOString().split('T')[0],
    type,
    amount
  });
  const saved = await saveLedgerToCloud();
  if (saved === false) return;
  amountInput.value = '';
  dateInput.value = '';
  renderTransactions();
  updateTicker();
}

// ------------------------ RENDER TRANSACTIONS ------------------------
function renderTransactions() {
  if (!currentCustomer) return;
  const cust = ledger[currentCustomer];
  transactionTable.innerHTML = '';
  let credits = cust.transactions.filter(t => t.type === 'Credit')
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  let debits = cust.transactions.filter(t => t.type === 'Debit')
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  const maxLen = Math.max(credits.length, debits.length);
  let runningBalance = 0, totalC = 0, totalD = 0;
  for (let i = 0; i < maxLen; i++) {
    const credit = credits[i], debit = debits[i];
    if (credit) { runningBalance += Number(credit.amount); totalC += Number(credit.amount); }
    if (debit) { runningBalance -= Number(debit.amount); totalD += Number(debit.amount); }
    const row = transactionTable.insertRow();
    row.innerHTML = `
      <td>${credit ? credit.date : ''}</td>
      <td class="credit-col">${credit ? '₹' + credit.amount : ''}${credit ? `
        <button class="delete-credit" onclick="deleteTransactionByType('${currentCustomer}', 'Credit', ${i})">🗑️</button>` : ''}
      </td>
      <td>${debit ? debit.date : ''}</td>
      <td class="debit-col">${debit ? '₹' + debit.amount : ''}${debit ? `
        <button class="delete-debit" onclick="deleteTransactionByType('${currentCustomer}', 'Debit', ${i})">🗑️</button>` : ''}
      </td>
      <td class="${runningBalance >= 0 ? 'balance-pos' : 'balance-neg'}">₹${runningBalance}</td>`;
  }
  const pending = getPendingDays(cust.transactions);
  summaryDiv.innerHTML = `
    <div style="text-align:center;margin-top:15px;">
      <div>उधार: <span style="color:green;font-weight:bold;">₹${totalC}</span></div>
      <div>जमा: <span style="color:blue;font-weight:bold;">₹${totalD}</span></div>
      <div>शेष: ₹${totalC - totalD}</div>
      <div style="color:${pending > 30 ? 'red' : 'black'}">⏳ Pending Days: <b>${pending}</b></div>
    </div>`;
}

// ------------------------ DELETE CUSTOMER ------------------------
deleteCustomerBtn.onclick = async () => {
  if (!currentCustomer) return;
  if (!confirm("Delete customer?")) return;
  ledger.__BIN__.customers.push({
    name: currentCustomer,
    ...ledger[currentCustomer],
    deletedAt: new Date().toISOString()
  });
  delete ledger[currentCustomer];
  const saved = await saveLedgerToCloud();
  if (saved === false) return;
  currentCustomer = null;
  renderCustomers();
  transactionTable.innerHTML = '';
  phoneList.innerHTML = '';
  customerTitle.textContent = '';
  updateTicker();
};

// ------------------------ DELETE SINGLE TRANSACTION ------------------------
async function deleteTransactionByType(customer, type, index) {
  if (!confirm("Move this transaction to Recycle Bin?")) return;
  const cust = ledger[customer];
  if (!cust) return;
  const sameType = cust.transactions.filter(t => t.type === type);
  const txn = sameType[index];
  if (!txn) return;
  const realIndex = cust.transactions.indexOf(txn);
  cust.transactions.splice(realIndex, 1);
  if (!ledger.__BIN__) ledger.__BIN__ = { customers: [], transactions: [] };
  ledger.__BIN__.transactions.push({ customer, ...txn, deletedAt: new Date().toISOString() });
  const saved = await saveLedgerToCloud();
  if (saved !== false) {
    renderTransactions();
    updateTicker();
  }
}

// ------------------------ TICKER ------------------------
function updateTicker() {
  let c = 0, d = 0;
  Object.values(ledger).forEach(v => {
    if (!v.transactions) return;
    v.transactions.forEach(t => t.type === 'Credit' ? c += Number(t.amount) : d += Number(t.amount));
  });
  ticker.textContent = `कुल उधार ₹${c} | कुल जमा ₹${d} | शेष ₹${c-d}`;
}

// ------------------------ PENDING FILTER ------------------------
filterPendingBtn.onclick = () => {
  const days = +pendingDaysInput.value;
  if (!days) return alert("Enter days");
  customerList.innerHTML = '';
  Object.keys(ledger).forEach(name => {
    if (name === "__BIN__") return;
    if (getPendingDays(ledger[name].transactions) >= days) {
      const li = document.createElement('li');
      li.textContent = name + ' 🔴';
      li.style.background = 'red';
      li.style.color = 'white';
      li.onclick = () => {
        currentCustomer = name;
        customerTitle.textContent = name;
        renderTransactions();
        updatePhoneList(ledger[name]);
      };
      customerList.appendChild(li);
    }
  });
};

// ------------------------ RECYCLE BIN ------------------------
openBinBtn.onclick = () => {
  if (typeof showBin === "function") showBin(ledger);
  else alert("Recycle Bin not loaded");
};

// ------------------------ DATE FORMAT HELPER ------------------------
function formatDate(dateStr) {
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-GB");
}

// ------------------------ WHATSAPP REMINDER ------------------------
whatsappReminderBtn.onclick = () => {
  if (!currentCustomer) return alert("Select a customer first");
  const cust = ledger[currentCustomer];
  if (!cust.transactions.length) return alert("No transactions found");
  const choice = prompt(`Choose option:
1 - Last entry
2 - All entries
3 - Only Udhar
4 - Only Jama
5 - Specific date entry (YYYY-MM-DD)`);
  if (!choice) return;
  let selected = [], balance = 0;
  cust.transactions.forEach(t => balance += t.type === "Credit" ? Number(t.amount) : -Number(t.amount));
  switch (choice) {
    case "1": selected = [cust.transactions[cust.transactions.length - 1]]; break;
    case "2": selected = cust.transactions; break;
    case "3": selected = cust.transactions.filter(t => t.type === "Credit"); break;
    case "4": selected = cust.transactions.filter(t => t.type === "Debit"); break;
    case "5": {
      const date = prompt("Enter date (YYYY-MM-DD)");
      if (!date) return;
      selected = cust.transactions.filter(t => t.date === date);
      if (!selected.length) return alert("No entry found for this date");
      break;
    }
    default: return alert("Invalid option");
  }
  let message = "";
  selected.forEach(t => message += t.type === "Credit"
    ? `Udhar ₹${t.amount} on ${formatDate(t.date)}\n`
    : `Jama ₹${t.amount} on ${formatDate(t.date)}\n`);
  message += `\nRemaining Balance: ₹${balance}`;
  const phone = cust.phones[0];
  if (!phone) return alert("No phone number found");
  const url = `https://wa.me/91${phone}?text=` + encodeURIComponent(message);
  openWhatsAppDirect(url);
};

// ------------------------ GENERATE PDF ------------------------
generatePDFBtn.onclick = () => {
  if (!currentCustomer) return alert("Select a customer first");
  const customer = ledger[currentCustomer];
  if (!customer.transactions || customer.transactions.length === 0) return alert("No transactions found");
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  doc.text(`Radhe Radhe Ledger`, 14, 10);
  doc.text(`Customer: ${currentCustomer}`, 14, 18);
  let balance = 0;
  const rows = customer.transactions.map(t => {
    balance += t.type === 'Credit' ? Number(t.amount) : -Number(t.amount);
    return [t.date, t.type === 'Credit' ? t.amount : '', t.type === 'Debit' ? t.amount : '', balance];
  });
  doc.autoTable({ startY: 25, head: [['Date', 'Credit', 'Debit', 'Running Balance']], body: rows });
  doc.save(`${currentCustomer}_ledger.pdf`);
};

// ------------------------ WHATSAPP OPEN HELPER (DO NOT MODIFY) ------------------------
function openWhatsAppDirect(url) {
  const a = document.createElement("a");
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
