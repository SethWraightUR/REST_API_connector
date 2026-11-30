Agent Instructions & Guidelines:
    Global rules: 
        Do not make changes to this file (AGENTS.md).
    Coding Rules:
        Write clean, readable, commented, and testable code.
        Ensure all code runs properly from the command line.
        Do not make mistakes.
        If there is ambiguity, ask for clarification before continuing.
    Workflow Steps:
        Explore the codebase before making multi-file changes.
        Verify test cases pass before finishing tasks.
    Reference material locations:
        universal-robots.com/support
        docs.universal-robots.com
        github.com/UniversalRobots
        http://localhost:50000/universal-robots/robot-api/docs
        https://supportportal.mobile-industrial-robots.com/
        https://docs.universal-robots.com/PolyScopeX_SDK_Documentation/build/SDK-v0.22/DesignGuidelines.html


Overall project scope: 
    Create a URCapX which allows a UR robot to send requests and receive responses from REST API servers. There should be pre-configured setups to connect to:
     - the Robot API of other UR robots
     - the REST API of MiR robots
    There should also be the ability to configure custom server connections where the user will define all parameters to complete a connection. 