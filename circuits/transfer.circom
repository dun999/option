pragma circom 2.1.6;
include "common.circom";
// Hand one side of a trade to a new holder in return for a payment note. The
// side stays private. The new key is public so that the other trader can still
// settle.
template Transfer(){
 signal input t[9];
 signal input expiry;
 signal input deadline;
 signal input side;
 signal input secret;
 signal input newKey;
 signal input payment;
 signal input until;
 signal output id;
 signal output next;
 signal details; signal salt;
 (details,id,salt) <== Terms()(t,expiry,deadline);
 Holder()(t,side,secret);
 signal other <== t[7]+side*(t[6]-t[7]);
 signal same <== IsEqual()([other,newKey]); same===0;
 signal buyerKey <== newKey+side*(t[6]-newKey);
 signal sellerKey <== t[7]+side*(newKey-t[7]);
 next <== Poseidon(6)([details,buyerKey,sellerKey,t[8],expiry,deadline]);
 _ <== Num2Bits(64)(until);
 signal bound <== payment*payment;
}
component main {public [newKey,payment,until]}=Transfer();
