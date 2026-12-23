pragma circom 2.1.6;
include "common.circom";
template Settle(){
 signal input t[9];
 signal input expiry;
 signal input deadline;
 signal input prices[25];
 signal output id;
 signal output buyer;
 signal output seller;
 id <== Terms()(t,expiry,deadline);
 signal sel[25]; signal matchPrice[25];
 var sum=0;
 for(var i=0;i<25;i++){
    sel[i] <== IsEqual()([t[0],i]); matchPrice[i] <== sel[i]*prices[i];
    sum+=matchPrice[i];
 }
 signal px <== sum;
 _ <== Num2Bits(60)(px);
 signal diff <== px-t[2]+2*t[1]*(t[2]-px);
 signal positive <== LessThan(62)([1<<60,(1<<60)+diff]);
 signal intrinsic <== positive*diff;
 signal gross <== intrinsic*t[3];
 signal quotient <-- gross \ 1000000;
 signal rem <== gross-quotient*1000000;
 _ <== Num2Bits(120)(quotient);
 _ <== Num2Bits(20)(rem);
 signal small <== LessThan(20)([rem,1000000]); small===1;
 signal lt <== LessThan(120)([quotient,t[5]]); signal limited <== t[5]+lt*(quotient-t[5]);
 // Zero in the sealed batch means no observation after recovery. Unwind both legs.
 signal missing <== IsZero()(px); signal payout <== limited+missing*(t[4]-limited);
 buyer <== Poseidon(3)([t[6],id+(1<<128),payout]);
 seller <== Poseidon(3)([t[7],id+(1<<128),t[5]+t[4]-payout]);
}
component main {public [expiry,deadline,prices]}=Settle();
