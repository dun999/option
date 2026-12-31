import { useState } from "react";
import { fmt, pot, stake, tradeId, type Side } from "../protocol";
import type { Bid, Offer, Request } from "../vault/model";
import { money } from "./charts";
import { countdown, TermsView } from "./terms-view";

// Answers to one request, the best first, and why the others gave none.
export type Reviewable =
  | { kind: "open"; answers: { from: string; reply: Offer }[]; none: Refused[] }
  | {
      kind: "exit";
      answers: { from: string; id: string; reply: Bid }[];
      none: Refused[];
    };
type Refused = { from: string; reason: string };

const dollars = (value: string | bigint) => "$" + money(fmt(value), 2);

function Choice({
  answers,
  selected,
  choose,
  amount,
}: {
  answers: { from: string }[];
  selected: number;
  choose: (index: number) => void;
  amount: (index: number) => string;
}) {
  return (
    <div className="answers" role="radiogroup" aria-label="Quotes">
      {answers.map(({ from }, index) => (
        <label key={from} className={index === selected ? "selected" : ""}>
          <input
            type="radio"
            name="quote"
            checked={index === selected}
            onChange={() => choose(index)}
          />
          <span>
            {from}
            {index === 0 && answers.length > 1 && <small>Best price</small>}
          </span>
          <b>{amount(index)}</b>
        </label>
      ))}
    </div>
  );
}

export function ReviewAnswers({
  review,
  time,
  busy,
  accept,
  leave,
}: {
  review: Reviewable;
  time: number;
  busy: string;
  accept: (reply: Offer) => void;
  leave: (id: string, reply: Bid) => void;
}) {
  const [selected, choose] = useState(0);
  const answer = review.answers[selected];
  if (!answer) return null;
  const until =
    "until" in answer.reply ? answer.reply.until : answer.reply.terms.deadline;
  const firmFor = until - Math.floor(time / 1000);
  const { terms, side } = answer.reply;
  const amounts = review.answers.map(({ reply }) =>
    dollars(reply.kind === "open" ? reply.terms.t[4] : reply.price),
  );
  const firm =
    firmFor > 0
      ? `This price is firm for ${countdown(firmFor)}.`
      : "This offer has expired. Request a new one.";
  return (
    <>
      <TermsView terms={terms} side={side} graph={review.kind === "open"} />
      <Choice
        answers={review.answers}
        selected={selected}
        choose={choose}
        amount={(index) => amounts[index]}
      />
      {review.none.map(({ from, reason }) => (
        <small key={from}>
          {from}: {reason}
        </small>
      ))}
      {answer.reply.kind === "open" ? (
        <>
          <p>
            {side === 0
              ? "Check all terms before accepting. You can lose the full premium."
              : `Check all terms before accepting. You lock ${dollars(terms.t[5])} and get it back at expiry with the premium, less the buyer's payout.`}{" "}
            {firm}
          </p>
          <button
            disabled={!!busy || firmFor <= 0}
            className="primary"
            onClick={() => accept(answer.reply as Offer)}
          >
            {side === 0
              ? `Accept and pay ${dollars(stake(terms, side))}`
              : `Accept and lock ${dollars(stake(terms, side))}`}
          </button>
        </>
      ) : (
        <>
          <p>
            You put in {dollars(stake(terms, side))}. Accepting ends your
            position now, and later prices no longer affect you. {firm}
          </p>
          <button
            disabled={!!busy || firmFor <= 0}
            className="primary"
            onClick={() =>
              "id" in answer && leave(answer.id, answer.reply as Bid)
            }
          >
            Accept and receive {dollars((answer.reply as Bid).price)}
          </button>
        </>
      )}
    </>
  );
}

// Answer somebody who wants to leave a position.
export function MakeBid({
  asked,
  holdsOther,
  worth,
  busy,
  send,
}: {
  asked: Request;
  holdsOther: boolean;
  worth: number | undefined;
  busy: string;
  send: (price: string) => void;
}) {
  const { terms, side } = asked;
  const [price, setPrice] = useState(worth ? worth.toFixed(2) : "");
  const most = fmt(pot(terms));
  const valid = +price > 0 && +price < most;
  const role = (value: Side) => (value === 0 ? "buyer" : "seller");
  return (
    <>
      <TermsView key={tradeId(terms)} terms={terms} />
      <p>
        {holdsOther
          ? `You hold the other side. Agree on a price, and the trade ends now: the ${role(side)} gets it, and you get the rest of the ${dollars(pot(terms))} in the trade.`
          : `Buy the ${role(side)}'s position. You take over their side until expiry.`}{" "}
        {worth !== undefined && `It is worth about $${money(worth, 2)} now.`}
      </p>
      <div className="field">
        <label htmlFor="bid">
          {holdsOther ? `Payment to the ${role(side)}` : "Your price"}
        </label>
        <div className="inputBox">
          <span>$</span>
          <input
            id="bid"
            autoFocus
            inputMode="decimal"
            value={price}
            onChange={(e) => {
              if (/^\d{0,10}(\.\d{0,2})?$/.test(e.target.value))
                setPrice(e.target.value);
            }}
          />
          <small>USD</small>
        </div>
      </div>
      <button
        className="primary"
        disabled={!valid || !!busy}
        onClick={() => send(price)}
      >
        Make this bid
      </button>
      <small>
        The bid stands for 30 minutes. You get a code to send back to them.
      </small>
    </>
  );
}
