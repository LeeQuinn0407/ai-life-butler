// ================== DOM References ==================
const messagesEl = document.getElementById('messages');
const inputEl = document.getElementById('messageInput');
const sendBtn = document.getElementById('sendBtn');
const imageBtn = document.getElementById('imageBtn');
const imageInput = document.getElementById('imageInput');
const imagePreview = document.getElementById('imagePreview');
const previewImg = document.getElementById('previewImg');
const removeImageBtn = document.getElementById('removeImageBtn');
const memoryBadge = document.getElementById('memoryBadge');
const synthesizeBtn = document.getElementById('synthesizeBtn');
const infoBtn = document.getElementById('infoBtn');
const infoModal = document.getElementById('infoModal');
const memoryStatus = document.getElementById('memoryStatus');
const chatContainer = document.getElementById('chatContainer');

let selectedImage = null;
let isTyping = false;
let memoryCount = 0;

// ================== Auto-resize Textarea ==================
inputEl.addEventListener('input', () => {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + 'px';
  sendBtn.disabled = !inputEl.value.trim() && !selectedImage;
});

// Enter to send (Shift+Enter for newline)
inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

// ================== Image Handling ==================
imageBtn.addEventListener('click', () => {
  // 直接打开相册/拍照选择
  imageInput.click();
});

imageInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  
  const reader = new FileReader();
  reader.onload = (ev) => {
    selectedImage = ev.target.result;
    previewImg.src = selectedImage;
    imagePreview.classList.remove('hidden');
    sendBtn.disabled = false;
  };
  reader.readAsDataURL(file);
  // 重置 input 以便重复选同一文件
  imageInput.value = '';
});

removeImageBtn.addEventListener('click', () => {
  selectedImage = null;
  imagePreview.classList.add('hidden');
  sendBtn.disabled = !inputEl.value.trim();
});

// ================== Send Message ==================
sendBtn.addEventListener('click', sendMessage);

async function sendMessage() {
  const text = inputEl.value.trim();
  if (!text && !selectedImage) return;
  if (isTyping) return;
  
  // 显示用户消息
  addMessage(text, selectedImage, 'user');
  
  // 清空输入
  inputEl.value = '';
  inputEl.style.height = 'auto';
  sendBtn.disabled = true;
  
  // 显示加载中
  const loadingId = showTyping();
  
  try {
    const formData = new FormData();
    if (text) formData.append('message', text);
    if (selectedImage) {
      // base64 转 blob
      const blob = dataURLToBlob(selectedImage);
      formData.append('image', blob, 'photo.jpg');
    }
    
    const res = await fetch('/api/chat', {
      method: 'POST',
      body: formData
    });
    
    const data = await res.json();
    
    // 移除加载状态
    removeTyping(loadingId);
    
    if (data.error) {
      addMessage(data.reply, null, 'ai');
      return;
    }
    
    addMessage(data.reply, null, 'ai');
    
    // 更新记忆计数
    if (data.memoryCount !== undefined) {
      memoryCount = data.memoryCount;
      memoryBadge.textContent = memoryCount + ' 条记忆';
      memoryStatus.textContent = '已记录 ' + memoryCount + ' 条记忆';
    }
    
  } catch (err) {
    removeTyping(loadingId);
    addMessage('网络出错了，请检查服务器是否在运行 🙇', null, 'ai');
  }
  
  // 清除图片
  selectedImage = null;
  imagePreview.classList.add('hidden');
}

// ================== 串联灵感 ==================
synthesizeBtn.addEventListener('click', async () => {
  if (isTyping) return;
  
  inputEl.value = '帮我串联最近的想法';
  sendMessage();
});

// ================== UI Helpers ==================
function addMessage(text, image, role) {
  const div = document.createElement('div');
  div.className = 'message ' + role;
  
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = role === 'user' ? '我' : '🤖';
  
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  
  if (image) {
    const img = document.createElement('img');
    img.className = 'msg-image';
    img.src = image;
    bubble.appendChild(img);
  }
  
  if (text) {
    // 支持简单的 Markdown 换行
    const paragraphs = text.split('\n').filter(p => p.trim());
    paragraphs.forEach(p => {
      const pEl = document.createElement('p');
      pEl.textContent = p;
      bubble.appendChild(pEl);
    });
  }
  
  div.appendChild(avatar);
  div.appendChild(bubble);
  messagesEl.appendChild(div);
  
  scrollToBottom();
}

function showTyping() {
  isTyping = true;
  const div = document.createElement('div');
  div.className = 'message ai typing';
  div.id = 'typing-' + Date.now();
  
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = '🤖';
  
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = '<div class="typing-indicator"><span></span><span></span><span></span></div>';
  
  div.appendChild(avatar);
  div.appendChild(bubble);
  messagesEl.appendChild(div);
  scrollToBottom();
  
  return div.id;
}

function removeTyping(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
  isTyping = false;
}

function scrollToBottom() {
  setTimeout(() => {
    chatContainer.scrollTop = chatContainer.scrollHeight;
  }, 50);
}

function dataURLToBlob(dataURL) {
  const parts = dataURL.split(',');
  const mime = parts[0].match(/:(.*?);/)[1];
  const bytes = atob(parts[1]);
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    arr[i] = bytes.charCodeAt(i);
  }
  return new Blob([arr], { type: mime });
}

// ================== Modal ==================
infoBtn.addEventListener('click', () => {
  infoModal.classList.remove('hidden');
});
document.querySelector('.close-btn').addEventListener('click', () => {
  infoModal.classList.add('hidden');
});
infoModal.addEventListener('click', (e) => {
  if (e.target === infoModal) infoModal.classList.add('hidden');
});

// ================== Load Memory Count on Start ==================
fetch('/api/health')
  .then(r => r.json())
  .then(data => {
    memoryCount = data.memories;
    memoryBadge.textContent = memoryCount + ' 条记忆';
    memoryStatus.textContent = '已记录 ' + memoryCount + ' 条记忆';
  })
  .catch(() => {});
