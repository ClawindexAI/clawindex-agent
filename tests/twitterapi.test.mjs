import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAllAgentsTwitter, checkTwitterProfile, getTwitterCache } from "../src/services/twitterapi.ts";

const agent = id => ({ id, links: { x: "https://x.com/" + id } });
const gone = () => Response.json({ code: "service_discontinued" }, { status: 410 });

function setup(t, respond) {
  const previous = process.env.TWITTER_API_KEY;
  process.env.TWITTER_API_KEY = "test";
  t.after(() => {
    if (previous === undefined) delete process.env.TWITTER_API_KEY;
    else process.env.TWITTER_API_KEY = previous;
    getTwitterCache().clear();
  });
  return t.mock.method(globalThis, "fetch", respond);
}

test("a service shutdown cannot replace a previous profile with a cached miss", async t => {
  setup(t, gone);
  const prior = { found: true, username: "prior", checkedAt: new Date(0).toISOString() };
  getTwitterCache().set("prior", prior);
  assert.equal(await checkTwitterProfile(agent("prior").links.x), null);
  assert.equal(getTwitterCache().get("prior"), prior);
});

test("after shutdown the batch only uses profiles still within their TTL", async t => {
  const fetch = setup(t, gone);
  const fresh = { found: true, username: "fresh", checkedAt: new Date().toISOString() };
  getTwitterCache().set("fresh", fresh);
  const results = await checkAllAgentsTwitter([agent("first"), agent("later"), agent("fresh")]);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual([...results], [["fresh", fresh]]);
  assert.equal(getTwitterCache().size, 1);
});

test("a different 410 does not stop the batch", async t => {
  const fetch = setup(t, () => Response.json({ code: "gone" }, { status: 410 }));
  const results = await checkAllAgentsTwitter([agent("one"), agent("two")]);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(results.get("two").found, false);
});
