// 1. КОНФИГУРАЦИЯ FIREBASE
const firebaseConfig = {
  apiKey: "AIzaSyABxfP2DCJslNMnJAPy2lLC8MjmWN1HBOI",
  authDomain: "triochat-studio.firebaseapp.com",
  databaseURL: "https://triochat-studio-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "triochat-studio",
  storageBucket: "triochat-studio.firebasestorage.app",
  messagingSenderId: "1048841185559",
  appId: "1:1048841185559:web:1d8bee17ba239560ba6f52"
};

const isDemoMode = firebaseConfig.apiKey === "YOUR_API_KEY";
let db = null;
let firebaseFns = null;

// 2. СКВОЗНОЕ ШИФРОВАНИЕ (PBKDF2 + AES-GCM)
async function deriveKey(password, roomName) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode("chat-salt-" + roomName),
      iterations: 100000,
      hash: "SHA-256"
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptData(key, payloadObj) {
  const enc = new TextEncoder();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = enc.encode(JSON.stringify(payloadObj));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);

  return {
    iv: btoa(String.fromCharCode(...iv)),
    data: btoa(String.fromCharCode(...new Uint8Array(ciphertext)))
  };
}

async function decryptData(key, encryptedObj) {
  try {
    const iv = Uint8Array.from(atob(encryptedObj.iv), c => c.charCodeAt(0));
    const data = Uint8Array.from(atob(encryptedObj.data), c => c.charCodeAt(0));
    const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
    return JSON.parse(new TextDecoder().decode(decrypted));
  } catch (e) {
    return null;
  }
}

// 3. БЕЗОПАСНАЯ ОЧИСТКА HTML (оставляем только цвета и переносы строк)
function sanitizeRichHtml(rawHtml) {
  const temp = document.createElement("div");
  temp.innerHTML = rawHtml;

  function cleanNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";

    const tag = node.tagName.toLowerCase();
    let childrenHtml = "";
    node.childNodes.forEach(child => {
      childrenHtml += cleanNode(child);
    });

    if (tag === "br") return "<br>";
    if (tag === "div" || tag === "p") return (childrenHtml ? "<br>" + childrenHtml : "");

    // Извлекаем цвет из span или font (который создает execCommand)
    const color = node.style?.color || node.getAttribute("color");
    if (color && /^(#[0-9a-fA-F]{3,6}|rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\))$/.test(color.trim())) {
      return '<span style="color:' + color.trim() + '; font-weight:600;">' + childrenHtml + '</span>';
    }

    return childrenHtml;
  }

  let result = "";
  temp.childNodes.forEach(child => {
    result += cleanNode(child);
  });
  return result.replace(/^<br>/, "");
}

// 4. ЛОГИКА ИНТЕРФЕЙСА И ВИЗУАЛЬНОЙ РАСКРАСКИ
let currentUser = "";
let currentRoom = "";
let cryptoKey = null;

const userColors = ["#c084fc", "#38bdf8", "#4ade80", "#fb923c", "#f472b6"];
function getAuthorColor(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return userColors[Math.abs(hash) % userColors.length];
}

const loginScreen = document.getElementById("login-screen");
const chatScreen = document.getElementById("chat-screen");
const messagesBox = document.getElementById("messages");
const msgInput = document.getElementById("msg-input");

document.getElementById("join-btn").addEventListener("click", async () => {
  const name = document.getElementById("username").value.trim();
  const room = document.getElementById("room-id").value.trim();
  const pass = document.getElementById("secret-key").value;

  if (!name || !room || !pass) {
    alert("Заполни имя, комнату и общий пароль!");
    return;
  }

  currentUser = name;
  currentRoom = room;
  cryptoKey = await deriveKey(pass, room);

  document.getElementById("header-room").textContent = "Комната: " + room;

  if (!isDemoMode && !db) {
    const cdn = "https://www." + "gstatic" + ".com/firebasejs/10.12.2/";
    const appMod = await import(cdn + "firebase-app.js");
    const dbMod = await import(cdn + "firebase-database.js");
    const app = appMod.initializeApp(firebaseConfig);
    db = dbMod.getDatabase(app);
    firebaseFns = dbMod;
  }

  if (isDemoMode) {
    document.getElementById("connection-status").textContent = "● Локальный тест (ключи Firebase не заданы)";
    document.getElementById("connection-status").style.color = "#facc15";
  }

  loginScreen.style.display = "none";
  chatScreen.style.display = "flex";
  messagesBox.innerHTML = "";

  if (!isDemoMode && db) {
    const { ref, query, limitToLast, onChildAdded } = firebaseFns;
    const roomRef = query(ref(db, "rooms/" + currentRoom + "/messages"), limitToLast(100));
    onChildAdded(roomRef, async (snapshot) => {
      const encrypted = snapshot.val();
      const decrypted = await decryptData(cryptoKey, encrypted);
      if (decrypted) {
        renderMessage(decrypted);
      } else {
        renderMessage({
          author: "Система",
          html: "🔒 [Не удалось расшифровать сообщение — другой пароль]",
          time: ""
        });
      }
    });
  } else {
    renderMessage({
      author: "Система",
      html: 'Выдели слово в строке ввода и нажми на кружок цвета — слово окрасится прямо в поле ввода! 🎨',
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    });
  }
});

document.getElementById("leave-btn").addEventListener("click", () => {
  chatScreen.style.display = "none";
  loginScreen.style.display = "flex";
});

// Мгновенная окраска выделенного текста в строке ввода без сброса выделения
document.querySelectorAll(".color-btn").forEach(btn => {
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault(); // Не даем фокусу и выделению текста сброситься при нажатии
    const color = btn.dataset.color;

    if (document.activeElement !== msgInput) {
      msgInput.focus();
    }

    document.execCommand("styleWithCSS", false, true);
    document.execCommand("foreColor", false, color);
  });
});

// Вставка чистого текста при Ctrl+V, чтобы не тянуть чужое форматирование с сайтов
msgInput.addEventListener("paste", (e) => {
  e.preventDefault();
  const text = (e.clipboardData || window.clipboardData).getData("text/plain");
  document.execCommand("insertText", false, text);
});

function renderMessage(msg) {
  const div = document.createElement("div");
  const isMine = msg.author === currentUser;
  div.className = "msg" + (isMine ? " mine" : "");

  const authorColor = getAuthorColor(msg.author);
  const safeContent = msg.html ? sanitizeRichHtml(msg.html) : sanitizeRichHtml(msg.text || "");

  div.innerHTML =
    '<div class="msg-author" style="color:' + authorColor + '">' + msg.author + '</div>' +
    '<div class="msg-body">' + safeContent + '</div>' +
    '<div class="msg-time">' + (msg.time || "") + '</div>';

  messagesBox.appendChild(div);
  messagesBox.scrollTop = messagesBox.scrollHeight;
}

async function sendMessage() {
  const plainText = msgInput.textContent.trim();
  if (!plainText) return;

  const cleanHtml = sanitizeRichHtml(msgInput.innerHTML);

  const payload = {
    author: currentUser,
    html: cleanHtml,
    time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  };

  msgInput.innerHTML = "";

  if (isDemoMode) {
    const encrypted = await encryptData(cryptoKey, payload);
    const decrypted = await decryptData(cryptoKey, encrypted);
    renderMessage(decrypted);
  } else {
    const { ref, push } = firebaseFns;
    const encrypted = await encryptData(cryptoKey, payload);
    await push(ref(db, "rooms/" + currentRoom + "/messages"), encrypted);
  }
}

document.getElementById("send-btn").addEventListener("click", sendMessage);
msgInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});
