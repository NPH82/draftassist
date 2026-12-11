/**
 * Read-only access to Sleeper's private GraphQL API, used only for the optional
 * "Connect Sleeper chat" feature (reading league and draft chat during a live draft).
 *
 * This API is undocumented and unsupported by Sleeper and can change without
 * notice. Only two operations are used: `login` (to get the user's session token)
 * and `messages(parent_id)` (to read chat). Nothing here posts, trades or edits.
 * Never log the password or the token.
 */

const axios = require('axios');

const GRAPHQL_URL = process.env.SLEEPER_GRAPHQL_URL || 'https://sleeper.app/graphql';

const http = axios.create({
  baseURL: GRAPHQL_URL,
  timeout: 10000,
  headers: { 'content-type': 'application/json' },
});

class SleeperPrivateApiError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'SleeperPrivateApiError';
    this.code = code || 'error';
  }
}

async function gql(query, variables, token) {
  let res;
  try {
    res = await http.post('', { query, variables }, {
      headers: token ? { authorization: token } : {},
    });
  } catch (err) {
    const status = err.response?.status;
    // Never include the request (it can hold the password) in the error.
    throw new SleeperPrivateApiError(`Sleeper did not answer (${status || err.code || 'network error'})`, 'unreachable');
  }
  const body = res.data;
  if (typeof body !== 'object' || body === null) {
    throw new SleeperPrivateApiError('Sleeper sent an unexpected reply', 'bad_reply');
  }
  if (Array.isArray(body.errors) && body.errors.length) {
    const first = body.errors[0] || {};
    const code = String(first.code || first.extensions?.code || '').toLowerCase();
    const message = String(first.message || 'Sleeper refused the request').slice(0, 200);
    if (code.includes('unauthorized') || /unauthori[sz]ed|not logged in|invalid token/i.test(message)) {
      throw new SleeperPrivateApiError('Sleeper says the saved login is no longer valid', 'unauthorized');
    }
    if (/captcha/i.test(code) || /captcha/i.test(message)) {
      throw new SleeperPrivateApiError('Sleeper asked for a captcha, so the app cannot sign in for you', 'captcha');
    }
    throw new SleeperPrivateApiError(message, code || 'error');
  }
  return body.data || {};
}

const LOGIN_QUERY = `query login($login: String, $password: String) {
  login(email_or_phone_or_username: $login, password: $password) { token user_id username }
}`;

/** Signs in to Sleeper once. Returns { token, userId, username }. */
async function login(loginValue, password) {
  let data;
  try {
    data = await gql(LOGIN_QUERY, { login: String(loginValue), password: String(password) });
  } catch (err) {
    // Any refusal other than "couldn't reach Sleeper" or a captcha is a failed sign-in.
    if (['unreachable', 'captcha', 'bad_reply'].includes(err.code)) throw err;
    throw new SleeperPrivateApiError('Sleeper did not accept that username and password', 'bad_login');
  }
  const user = data.login;
  if (!user || !user.token) {
    throw new SleeperPrivateApiError('Sleeper did not accept that username and password', 'bad_login');
  }
  return { token: String(user.token), userId: user.user_id ? String(user.user_id) : null, username: user.username || null };
}

const MESSAGES_QUERY = `query messages($parent_id: Snowflake!) {
  messages(parent_id: $parent_id, order_by: "desc") {
    message_id author_id author_display_name author_is_bot text created
  }
}`;

/** Newest chat messages for a league id or draft id (read-only; does not mark anything read). */
async function getMessages(parentId, token) {
  if (!token) throw new SleeperPrivateApiError('No Sleeper login saved', 'unauthorized');
  const data = await gql(MESSAGES_QUERY, { parent_id: String(parentId) }, token);
  return Array.isArray(data.messages) ? data.messages : [];
}

module.exports = {
  SleeperPrivateApiError,
  login,
  getMessages,
};
