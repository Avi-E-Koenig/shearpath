import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { expect, it } from 'vitest';

@Injectable()
class Clock {
  now = () => 42;
}

@Injectable()
class UsesClock {
  // No @Inject token: NestJS finds Clock only through emitted design:paramtypes.
  constructor(readonly clock: Clock) {}
}

it('injects by constructor type, so decorator metadata is emitted', async () => {
  const moduleRef = await Test.createTestingModule({ providers: [Clock, UsesClock] }).compile();
  expect(moduleRef.get(UsesClock).clock.now()).toBe(42);
});
