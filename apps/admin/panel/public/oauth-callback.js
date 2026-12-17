// Google sends the token after the # of this address; it goes to the panel that opened the window.
const answer = new URLSearchParams(location.hash.slice(1));
history.replaceState(null, '', location.pathname);
window.opener?.postMessage(
  {
    type: 'remembrew-oauth',
    state: answer.get('state'),
    accessToken: answer.get('access_token'),
    expiresIn: answer.get('expires_in'),
    error: answer.get('error'),
  },
  location.origin,
);
window.close();
