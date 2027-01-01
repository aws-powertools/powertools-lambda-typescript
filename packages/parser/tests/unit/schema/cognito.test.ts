import { describe, expect, it } from 'vitest';
import {
  CreateAuthChallengeTriggerSchema,
  CustomEmailSenderTriggerSchema,
  CustomMessageTriggerSchema,
  CustomSMSSenderTriggerSchema,
  DefineAuthChallengeTriggerSchema,
  MigrateUserTriggerSchema,
  PostAuthenticationTriggerSchema,
  PostConfirmationTriggerSchema,
  PreAuthenticationTriggerSchema,
  PreSignupTriggerSchema,
  PreTokenGenerationTriggerSchemaV1,
  PreTokenGenerationTriggerSchemaV2AndV3,
  VerifyAuthChallengeTriggerSchema,
} from '../../../src/schemas/cognito.js';
import { getTestEvent, omit } from '../helpers/utils.js';

describe('Schemas: Cognito User Pool', () => {
  const baseEvent = getTestEvent({
    eventsPath: 'cognito',
    filename: 'base',
  });

  // Shapes captured from a live user pool, derived from the base event
  const userAttributes = {
    sub: '11111111-2222-3333-4444-555555555555',
    email_verified: 'true',
    'cognito:user_status': 'CONFIRMED',
    email: 'user@example.com',
  };
  const adminCallerContext = {
    awsSdkVersion: 'aws-sdk-unknown-unknown',
    clientId: 'CLIENT_ID_NOT_APPLICABLE',
  };
  const customEmailSenderRequest = {
    userAttributes,
    type: 'customEmailSenderRequestV1',
    code: 'AYADeIZczazd30Tm9/+4',
    clientMetadata: null,
  };
  const capturedEvents = [
    {
      name: 'PreSignUp_AdminCreateUser',
      schema: PreSignupTriggerSchema,
      event: {
        ...baseEvent,
        callerContext: adminCallerContext,
        triggerSource: 'PreSignUp_AdminCreateUser',
        request: { userAttributes, validationData: null },
        response: {
          autoConfirmUser: false,
          autoVerifyEmail: false,
          autoVerifyPhone: false,
        },
      },
    },
    {
      name: 'PostConfirmation_ConfirmForgotPassword',
      schema: PostConfirmationTriggerSchema,
      event: {
        ...baseEvent,
        triggerSource: 'PostConfirmation_ConfirmForgotPassword',
        request: { userAttributes },
      },
    },
    {
      name: 'PostConfirmation_ConfirmSignUp (admin-confirm-sign-up)',
      schema: PostConfirmationTriggerSchema,
      event: {
        ...baseEvent,
        callerContext: {
          awsSdkVersion: 'aws-sdk-unknown-unknown',
          clientId: null,
        },
        triggerSource: 'PostConfirmation_ConfirmSignUp',
        request: { userAttributes },
      },
    },
    {
      name: 'CustomEmailSender_ForgotPassword',
      schema: CustomEmailSenderTriggerSchema,
      event: {
        ...omit(['response'], baseEvent),
        triggerSource: 'CustomEmailSender_ForgotPassword',
        request: customEmailSenderRequest,
      },
    },
    {
      name: 'CustomEmailSender_AdminCreateUser',
      schema: CustomEmailSenderTriggerSchema,
      event: {
        ...omit(['response'], baseEvent),
        callerContext: adminCallerContext,
        triggerSource: 'CustomEmailSender_AdminCreateUser',
        request: customEmailSenderRequest,
      },
    },
    {
      name: 'DefineAuthChallenge_Authentication (first call)',
      schema: DefineAuthChallengeTriggerSchema,
      event: {
        ...baseEvent,
        triggerSource: 'DefineAuthChallenge_Authentication',
        request: { userAttributes, session: [] },
        response: {
          challengeName: null,
          issueTokens: null,
          failAuthentication: null,
        },
      },
    },
    {
      name: 'CreateAuthChallenge_Authentication (first call)',
      schema: CreateAuthChallengeTriggerSchema,
      event: {
        ...baseEvent,
        triggerSource: 'CreateAuthChallenge_Authentication',
        request: {
          userAttributes,
          challengeName: 'CUSTOM_CHALLENGE',
          session: [],
        },
        response: {
          publicChallengeParameters: null,
          privateChallengeParameters: null,
          challengeMetadata: null,
        },
      },
    },
    {
      name: 'VerifyAuthChallengeResponse_Authentication',
      schema: VerifyAuthChallengeTriggerSchema,
      event: {
        ...baseEvent,
        triggerSource: 'VerifyAuthChallengeResponse_Authentication',
        request: {
          userAttributes,
          privateChallengeParameters: { answer: '42' },
          challengeAnswer: '42',
        },
        response: { answerCorrect: null },
      },
    },
  ];

  it.each(capturedEvents)(
    'parses a $name event captured from a user pool',
    ({ schema, event }) => {
      // Act
      const result = schema.parse(event);

      // Assess
      expect(result).toStrictEqual(event);
    }
  );

  it('parses a valid pre-signup event', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.triggerSource = 'PreSignUp_SignUp';
    event.request = {
      userAttributes: {},
      validationData: null,
    };
    event.response = {
      autoConfirmUser: false,
      autoVerifyEmail: false,
      autoVerifyPhone: false,
    };

    // Act
    const result = PreSignupTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the pre-signup event is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => PreSignupTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid post-confirmation event', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.triggerSource = 'PostConfirmation_ConfirmSignUp';
    event.request = {
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
    };

    // Act
    const result = PostConfirmationTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the post-confirmation event is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => PostConfirmationTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid post-authentication event', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.triggerSource = 'PostAuthentication_Authentication';
    event.request = {
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
      newDeviceUsed: false,
      clientMetadata: {
        someKey: 'someValue',
      },
    };

    // Act
    const result = PostAuthenticationTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the post-authentication event is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => PostAuthenticationTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid pre-authentication event', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.triggerSource = 'PreAuthentication_Authentication';
    event.request = {
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
      userNotFound: false,
    };

    // Act
    const result = PreAuthenticationTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('parses a valid pre-authentication event with null validationData', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.triggerSource = 'PreAuthentication_Authentication';
    event.request = {
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
      userNotFound: false,
      validationData: null,
    };

    // Act
    const result = PreAuthenticationTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the pre-authentication event is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => PreAuthenticationTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid migrate user event', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.triggerSource = 'UserMigration_Authentication';
    event.request = {
      password: 'string',
      validationData: {
        key1: 'value1',
      },
      clientMetadata: {
        key2: 'value2',
      },
    };
    event.response = {
      userAttributes: null,
      forceAliasCreation: null,
      enableSMSMFA: null,
      finalUserStatus: null,
      messageAction: null,
      desiredDeliveryMediums: null,
    };

    // Act
    const result = MigrateUserTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the migrate user event is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => MigrateUserTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid custom message event', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.triggerSource = 'CustomMessage_SignUp';
    event.request = {
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
      codeParameter: 'string',
      usernameParameter: 'string',
      clientMetadata: {
        key1: 'value1',
      },
      linkParameter: 'string',
    };
    event.response = {
      smsMessage: null,
      emailMessage: null,
      emailSubject: null,
    };

    // Act
    const result = CustomMessageTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the custom message event is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => CustomMessageTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid custom message event with custom email sender', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    delete event.response;
    event.triggerSource = 'CustomEmailSender_SignUp';
    event.request = {
      type: 'customEmailSenderRequestV1',
      code: 'string',
      clientMetadata: {
        key1: 'value1',
      },
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
    };

    // Act
    const result = CustomEmailSenderTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the custom message event with custom email sender is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => CustomEmailSenderTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid custom message event with custom SMS sender', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    delete event.response;
    event.triggerSource = 'CustomSMSSender_SignUp';
    event.request = {
      type: 'customSMSSenderRequestV1',
      code: 'string',
      clientMetadata: {
        key1: 'value1',
      },
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
    };

    // Act
    const result = CustomSMSSenderTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the custom message event with custom SMS sender is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => CustomSMSSenderTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid define auth challenge event', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.triggerSource = 'DefineAuthChallenge_Authentication';
    event.request = {
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
      session: [
        {
          challengeName: 'SRP_A',
          challengeResult: true,
          challengeMetadata: 'metadata',
        },
      ],
      clientMetadata: { key: 'value' },
      userNotFound: false,
    };

    // Act
    const result = DefineAuthChallengeTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the define auth challenge event is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => DefineAuthChallengeTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid create auth challenge event', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.triggerSource = 'CreateAuthChallenge_Authentication';
    event.request = {
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
      challengeName: 'CUSTOM_CHALLENGE',
      session: [
        {
          challengeName: 'SRP_A',
          challengeResult: true,
          challengeMetadata: 'metadata',
        },
      ],
      clientMetadata: { key: 'value' },
      userNotFound: false,
    };

    // Act
    const result = CreateAuthChallengeTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the create auth challenge event is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => CreateAuthChallengeTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid verify auth challenge event', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.triggerSource = 'VerifyAuthChallengeResponse_Authentication';
    event.request = {
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
      privateChallengeParameters: { answer: 'expectedAnswer' },
      challengeAnswer: 'expectedAnswer',
      clientMetadata: { key: 'value' },
      userNotFound: false,
    };
    event.response = {
      answerCorrect: true,
    };

    // Act
    const result = VerifyAuthChallengeTriggerSchema.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('throws if the verify auth challenge event is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => VerifyAuthChallengeTriggerSchema.parse(event)).toThrow();
  });

  it('parses a valid pre-token generation event v1', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.request = {
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
      groupConfiguration: {
        groupsToOverride: ['group1', 'group2'],
        iamRolesToOverride: ['role1', 'role2'],
        preferredRole: 'role1',
      },
      clientMetadata: { key: 'value' },
    };

    // Act
    const result = PreTokenGenerationTriggerSchemaV1.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it('parses a valid pre-token generation event v1 with null preferredRole', () => {
    // Prepare
    const event = structuredClone(baseEvent);
    event.request = {
      userAttributes: {
        sub: '42051434-5091-70ec-4b71-7c26db407ea4',
        'cognito:user_status': 'CONFIRMED',
      },
      groupConfiguration: {
        groupsToOverride: ['group1', 'group2'],
        iamRolesToOverride: ['role1', 'role2'],
        preferredRole: null,
      },
      clientMetadata: { key: 'value' },
    };

    // Act
    const result = PreTokenGenerationTriggerSchemaV1.parse(event);

    // Assess
    expect(result).toEqual(event);
  });

  it.each([
    {
      name: 'v1',
      schema: PreTokenGenerationTriggerSchemaV1,
      version: '1',
      request: {},
    },
    {
      name: 'v2',
      schema: PreTokenGenerationTriggerSchemaV2AndV3,
      version: '2',
      request: { scopes: ['openid'] },
    },
    {
      name: 'v3',
      schema: PreTokenGenerationTriggerSchemaV2AndV3,
      version: '3',
      request: { scopes: ['openid'] },
    },
  ])(
    'parses a pre-token generation event $name with null groupConfiguration',
    ({ schema, version, request }) => {
      // Prepare
      const event = {
        ...structuredClone(baseEvent),
        version,
        triggerSource: 'TokenGeneration_Authentication',
        request: { userAttributes, groupConfiguration: null, ...request },
        response: {},
      };

      // Act
      const result = schema.parse(event);

      // Assess
      expect(result).toEqual(event);
    }
  );

  it('throws if the pre-token generation event v1 is missing a required field', () => {
    // Prepare
    const event = structuredClone(baseEvent);

    // Act & Assess
    expect(() => PreTokenGenerationTriggerSchemaV1.parse(event)).toThrow();
  });

  // Shapes of the triggers Cognito can invoke without any client metadata
  const nullClientMetadataEvents = [
    {
      name: 'pre-signup',
      schema: PreSignupTriggerSchema,
      triggerSource: 'PreSignUp_SignUp',
      request: { userAttributes, validationData: null, clientMetadata: null },
      response: {
        autoConfirmUser: false,
        autoVerifyEmail: false,
        autoVerifyPhone: false,
      },
    },
    {
      name: 'post-confirmation',
      schema: PostConfirmationTriggerSchema,
      triggerSource: 'PostConfirmation_ConfirmSignUp',
      request: { userAttributes, clientMetadata: null },
      response: {},
    },
    {
      name: 'post-authentication',
      schema: PostAuthenticationTriggerSchema,
      triggerSource: 'PostAuthentication_Authentication',
      request: { userAttributes, newDeviceUsed: false, clientMetadata: null },
      response: {},
    },
    {
      name: 'pre-token generation v1',
      schema: PreTokenGenerationTriggerSchemaV1,
      triggerSource: 'TokenGeneration_Authentication',
      request: {
        userAttributes,
        groupConfiguration: {
          groupsToOverride: ['group1'],
          iamRolesToOverride: ['role1'],
          preferredRole: 'role1',
        },
        clientMetadata: null,
      },
      response: {},
    },
    {
      name: 'migrate user',
      schema: MigrateUserTriggerSchema,
      triggerSource: 'UserMigration_Authentication',
      request: { password: 'string', clientMetadata: null },
      response: {
        userAttributes: null,
        forceAliasCreation: null,
        enableSMSMFA: null,
        finalUserStatus: null,
        messageAction: null,
        desiredDeliveryMediums: null,
      },
    },
    {
      name: 'custom message',
      schema: CustomMessageTriggerSchema,
      triggerSource: 'CustomMessage_SignUp',
      request: {
        userAttributes,
        codeParameter: 'string',
        linkParameter: null,
        usernameParameter: null,
        clientMetadata: null,
      },
      response: { smsMessage: null, emailMessage: null, emailSubject: null },
    },
    {
      name: 'define auth challenge',
      schema: DefineAuthChallengeTriggerSchema,
      triggerSource: 'DefineAuthChallenge_Authentication',
      request: { userAttributes, session: [], clientMetadata: null },
      response: {},
    },
    {
      name: 'create auth challenge',
      schema: CreateAuthChallengeTriggerSchema,
      triggerSource: 'CreateAuthChallenge_Authentication',
      request: {
        userAttributes,
        challengeName: 'CUSTOM_CHALLENGE',
        session: [],
        clientMetadata: null,
      },
      response: {},
    },
    {
      name: 'verify auth challenge',
      schema: VerifyAuthChallengeTriggerSchema,
      triggerSource: 'VerifyAuthChallengeResponse_Authentication',
      request: {
        userAttributes,
        privateChallengeParameters: { answer: 'expectedAnswer' },
        challengeAnswer: 'expectedAnswer',
        clientMetadata: null,
      },
      response: { answerCorrect: true },
    },
  ];

  it.each(nullClientMetadataEvents)(
    'parses a $name event with null client metadata',
    ({ schema, triggerSource, request, response }) => {
      // Prepare
      const event = {
        ...structuredClone(baseEvent),
        triggerSource,
        request,
        response,
      };

      // Act
      const result = schema.parse(event);

      // Assess
      expect(result).toEqual(event);
    }
  );
});
