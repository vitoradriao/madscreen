import assert from "node:assert/strict";
import { test } from "node:test";
import { createJoinNotice, createJoinSound } from "../../apps/madscreen-app/src/join-sound.ts";

test("aviso de entrada ignora hello, duplicatas, prévia e conexão adicional", () => {
  let notices = 0;
  const notice = createJoinNotice("self", () => notices++);
  notice({type:"hello", participants:[{viewerId:"old",uid:"old",name:"Pessoa"}]});
  const join = (viewerId, uid) => notice({type:"viewer_joined",viewerId,uid});
  join("self-preview", "self"); join("old-extra", "old");
  join("new", "friend"); join("new", "friend"); join("new-extra", "friend");
  assert.equal(notices, 1);
  notice({type:"viewer_left",viewerId:"new"}); join("new", "friend");
  assert.equal(notices, 1);
  notice({type:"viewer_left",viewerId:"new"}); notice({type:"viewer_left",viewerId:"new-extra"});
  join("returned", "friend"); assert.equal(notices, 2);
});

test("som agenda duas notas limitadas, respeita preferência e libera contexto", () => {
  const previous = Object.fromEntries(["document","AudioContext","localStorage"].map(key=>[key,globalThis[key]]));
  const notes=[]; let closed=0, disabled=false;
  globalThis.document=new EventTarget();
  globalThis.localStorage={getItem:()=>disabled?"off":null};
  globalThis.AudioContext=class {
    state="running";currentTime=10;destination={};
    createOscillator(){const note={frequency:{value:0},connect(){},disconnect(){},start(at){this.at=at;},stop(at){this.until=at;}};notes.push(note);return note;}
    createGain(){return {gain:{setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}};}
    async close(){closed++;}
  };
  try {
    const sound=createJoinSound();
    sound.play(); assert.equal(notes.length,0);
    document.dispatchEvent(new Event("pointerdown"));
    disabled=true;sound.play();assert.equal(notes.length,0);
    disabled=false;sound.play();sound.play();assert.equal(notes.length,2);
    assert.deepEqual(notes.map(note=>note.frequency.value),[660,880]);
    assert.ok(notes.every(note=>note.until-note.at<0.18));
    sound.dispose(); sound.play(); assert.equal(notes.length,2);assert.equal(closed,1);
  } finally { for(const [key,value] of Object.entries(previous)) {if(value===undefined)delete globalThis[key];else globalThis[key]=value;} }
});
