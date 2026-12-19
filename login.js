const loginBtn = document.getElementById('loginBtn');
const password = document.getElementById('password');

loginBtn.onclick = async () => {
  const value = password.value;
  if (!value) {
    alert('Enter Password');
    return;
  }
  loginBtn.disabled = true;
  try {
    const { error } = await window.supabaseClient.auth.signInWithPassword({
      email: window.LEDGER_ADMIN_EMAIL,
      password: value
    });
    if (error) throw error;
    window.location.href = "ledger.html";
  } catch (err) {
    console.error("Login failed:", err);
    alert("Incorrect password or login failed. Please try again.");
  } finally {
    loginBtn.disabled = false;
  }
};

password.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') loginBtn.click();
});
