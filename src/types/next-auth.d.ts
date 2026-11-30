import "next-auth";

declare module "next-auth" {
  interface User {
    sessionVersion?: number;
    id: string;
    email: string;
    name: string;
    role: string;
  }

  interface Session {
    user: {
      sessionVersion: number;
      id: string;
      email: string;
      name: string;
      role: string;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    sessionVersion?: number;
    id: string;
    role: string;
  }
}
