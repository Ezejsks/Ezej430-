const list = document.querySelector('#comment-list');
const composer = document.querySelector('#comment-composer');
const input = document.querySelector('#comment-input');
const status = document.querySelector('#conversation-status');
const countLabel = document.querySelector('#conversation-count');

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function safeMessage(parent, raw) {
  const source = String(raw || '');
  const linkPattern = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let cursor = 0;
  let match;
  while ((match = linkPattern.exec(source))) {
    parent.append(document.createTextNode(source.slice(cursor, match.index)));
    const link = document.createElement('a');
    link.href = match[2];
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = match[1];
    parent.append(link);
    cursor = linkPattern.lastIndex;
  }
  parent.append(document.createTextNode(source.slice(cursor)));
}

function authorBlock(author) {
  const username = author?.username || 'someone';
  const link = element('a', 'comment-author');
  link.href = 'https://websim.com/@' + encodeURIComponent(username);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const avatar = document.createElement('img');
  avatar.className = 'comment-avatar';
  avatar.src = author?.avatar_url || 'https://images.websim.com/avatar/' + encodeURIComponent(username);
  avatar.alt = '';
  avatar.loading = 'lazy';
  avatar.onerror = () => { avatar.hidden = true; };
  link.append(avatar, element('span', '', '@' + username));
  return link;
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function makeReplyForm(comment) {
  const form = element('form', 'reply-composer');
  const box = document.createElement('textarea');
  box.rows = 2;
  box.maxLength = 1000;
  box.required = true;
  box.placeholder = 'Write a reply…';
  box.setAttribute('aria-label', 'Write a reply');
  const button = element('button', 'small-button corrupt-button', 'Reply');
  button.type = 'submit';
  form.append(box, button);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const content = box.value.trim();
    if (!content) return;
    button.disabled = true;
    status.textContent = 'Posting reply…';
    try {
      const result = await window.websim.postComment({ content, parent_comment_id: comment.id });
      if (result?.error) throw new Error(result.error);
      box.value = '';
      form.remove();
      status.textContent = 'Reply posted.';
      await loadComments();
    } catch (error) {
      status.textContent = error?.message || 'Could not post your reply.';
      button.disabled = false;
    }
  });
  return form;
}

function renderReplies(parent, comment, replies) {
  const replyWrap = element('div', 'comment-replies');
  for (const reply of replies || []) replyWrap.append(renderComment(reply, true));
  if (replies?.length) parent.append(replyWrap);
  const count = Number(comment.reply_count || 0);
  if (count > (replies?.length || 0)) {
    const more = element('button', 'more-replies', 'View ' + (count - (replies?.length || 0)) + ' more repl' + (count - (replies.length || 0) === 1 ? 'y' : 'ies'));
    more.type = 'button';
    more.addEventListener('click', async () => {
      more.disabled = true;
      try {
        const page = await window.websim.getCommentReplies(comment.id, { first: 50 });
        replyWrap.replaceChildren(...page.comments.map(reply => renderComment(reply, true)));
        more.remove();
      } catch {
        more.disabled = false;
        status.textContent = 'Could not load replies.';
      }
    });
    parent.append(more);
  }
}

function renderComment(comment, isReply = false) {
  const card = element('article', isReply ? 'comment reply' : 'comment');
  const meta = element('div', 'comment-meta');
  meta.append(authorBlock(comment.author));
  const time = element('time', 'comment-time', formatDate(comment.created_at));
  if (comment.created_at) time.dateTime = comment.created_at;
  meta.append(time);
  const body = element('div', 'comment-body');
  safeMessage(body, comment.raw_content || '');
  card.append(meta, body);
  if (!isReply) {
    const actions = element('div', 'comment-actions');
    const replyButton = element('button', 'reply-button', 'Reply');
    replyButton.type = 'button';
    replyButton.addEventListener('click', () => {
      const existing = card.querySelector('.reply-composer');
      if (existing) existing.remove();
      else card.append(makeReplyForm(comment));
    });
    actions.append(replyButton);
    card.append(actions);
    const inlineReplies = comment.replies?.comments || [];
    renderReplies(card, comment, inlineReplies);
  }
  return card;
}

async function loadComments() {
  if (!window.websim?.getComments) {
    status.textContent = 'Comments are unavailable right now.';
    return;
  }
  try {
    const page = await window.websim.getComments({ first: 30, include_count: true, include_replies: 3 });
    list.replaceChildren(...page.comments.map(comment => renderComment(comment)));
    countLabel.textContent = page.count == null ? '' : String(page.count) + (page.count === 1 ? ' message' : ' messages');
    if (!page.comments.length) list.append(element('p', 'conversation-empty', 'Start the conversation.'));
    status.textContent = '';
  } catch (error) {
    status.textContent = error?.message || 'Could not load comments.';
  }
}

composer.addEventListener('submit', async event => {
  event.preventDefault();
  const content = input.value.trim();
  if (!content) return;
  const button = composer.querySelector('button');
  button.disabled = true;
  status.textContent = 'Posting…';
  try {
    const result = await window.websim.postComment({ content });
    if (result?.error) throw new Error(result.error);
    input.value = '';
    status.textContent = 'Posted.';
    await loadComments();
  } catch (error) {
    status.textContent = error?.message || 'Could not post your comment.';
  } finally {
    button.disabled = false;
  }
});

if (window.websim?.addEventListener) {
  window.websim.addEventListener('comment:created', () => {
    void loadComments();
  });
}
void loadComments();
